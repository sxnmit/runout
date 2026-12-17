// Venue staff management on a real Postgres 16, through the same pooled
// connection the deployed server uses (postgresStore), which sends every
// parameter as text: each call into 0102's functions has to cast every
// parameter itself, which PGlite can't show. The whole journey runs once:
// an owner makes a venue, invites by email, the wrong sign-in is refused,
// the right one previews and accepts, the owner changes their role and
// removes them; the account role and the audit log follow.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { parseInviteToken } from "@runout/domain/venue-access";
import postgres from "postgres";
import { acceptInvite, cancelInvite, changeMember, createVenue, invite, myVenues, peekInvite, staffList } from "../src/server/venue-access.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
const OWNER = "0b000000-0000-4000-8000-0000000000a1";
const SAM = "0b000000-0000-4000-8000-0000000000a2";
const EVE = "0b000000-0000-4000-8000-0000000000a3";
let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("staff");
  // Supabase's auth.users has an email column; the stand-in doesn't, so it is added here.
  cluster.psqlFile(
    "staff",
    supabaseLike(`alter role runout_server login;
      alter table auth.users add column if not exists email text;
      insert into auth.users (id, email) values ('${OWNER}', 'owner@example.com'), ('${SAM}', 'Sam@Example.com'), ('${EVE}', 'eve@example.com');
      insert into public.accounts (user_id, display_name) values ('${OWNER}', 'Olu'), ('${SAM}', 'Sam');
      `),
  );
});
after(() => cluster?.stop());

const ok = <T>(o: { ok: true; reply: T } | { ok: false; message: string } | null): T => {
  assert.ok(o && o.ok, JSON.stringify(o));
  return (o as { ok: true; reply: T }).reply;
};

test("venue staff journey runs on real Postgres: casts on every parameter, role and audit follow", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresStore({ host: dir, port, user: "runout_server", database: "staff" });
  const now = Date.now();

  const venue = ok(await createVenue(store, { userId: OWNER, name: "Shy Lounge", timezone: "America/Toronto" })).venue;
  assert.deepEqual(ok(await myVenues(store, { userId: OWNER })).venues, [{ venueId: venue.id, name: "Shy Lounge", role: "owner" }]);

  // Invite by email: stored lower case; a second invite to the address replaces the first.
  const first = ok(await invite(store, { venueId: venue.id, userId: OWNER, role: "staff", email: " SAM@example.com ", now }));
  assert.equal(first.email, "sam@example.com");
  const second = ok(await invite(store, { venueId: venue.id, userId: OWNER, role: "manager", email: "sam@example.com", now }));
  const list = ok(await staffList(store, { venueId: venue.id, userId: OWNER, now }));
  assert.equal(list.role, "owner");
  assert.deepEqual(list.invites.map((i) => [i.inviteId, i.email, i.role, i.expired]), [[second.inviteId, "sam@example.com", "manager", false]]);
  assert.deepEqual(list.staff.map((s) => [s.role, s.displayName, s.email, s.you]), [["owner", "Olu", "owner@example.com", true]]);

  // The first link no longer works; the second is for Sam's address only.
  assert.equal(ok(await peekInvite(store, { userId: SAM, token: parseInviteToken(first.token), now })).state, "not-valid");
  const evePeek = ok(await peekInvite(store, { userId: EVE, token: parseInviteToken(second.token), now }));
  assert.deepEqual([evePeek.state, "venueName" in evePeek && evePeek.venueName], ["wrong-email", "Shy Lounge"]);
  const eveTry = await acceptInvite(store, { userId: EVE, token: parseInviteToken(second.token), now });
  assert.ok(!eveTry.ok && /different email/.test(eveTry.message), JSON.stringify(eveTry));
  assert.equal(ok(await peekInvite(store, { userId: SAM, token: parseInviteToken(second.token), now })).state, "open");
  assert.deepEqual(ok(await acceptInvite(store, { userId: SAM, token: parseInviteToken(second.token), now })), { venueId: venue.id, role: "manager" });
  assert.equal(ok(await peekInvite(store, { userId: SAM, token: parseInviteToken(second.token), now })).state, "used");

  // Inviting Sam's address again is refused: they're on the staff.
  const again = await invite(store, { venueId: venue.id, userId: OWNER, role: "staff", email: "sam@example.com", now });
  assert.ok(!again.ok && again.field === "email", JSON.stringify(again));

  // A manager sees the staff but no emails and no invites, and can't change roles.
  const asSam = ok(await staffList(store, { venueId: venue.id, userId: SAM, now }));
  assert.deepEqual([asSam.role, asSam.invites, asSam.staff.every((s) => s.email === null)], ["manager", [], true]);
  assert.equal((await changeMember(store, { venueId: venue.id, userId: SAM, memberId: OWNER, role: "staff" })).ok, false);
  assert.equal((await staffList(store, { venueId: venue.id, userId: EVE, now }))?.ok, false);

  // A link-only invite still works for anyone; cancelling one removes it from the list.
  const link = ok(await invite(store, { venueId: venue.id, userId: OWNER, role: "staff", now }));
  ok(await cancelInvite(store, { venueId: venue.id, userId: OWNER, inviteId: link.inviteId }));
  assert.deepEqual(ok(await staffList(store, { venueId: venue.id, userId: OWNER, now })).invites, []);

  // The owner changes Sam's role, then removes them.
  assert.deepEqual(ok(await changeMember(store, { venueId: venue.id, userId: OWNER, memberId: SAM, role: "staff" })), { userId: SAM, role: "staff" });
  const owner = postgres({ host: dir, port, user: "postgres", database: "staff", max: 1, onnotice: () => {} });
  const roles = async (u: string) => (await owner`select role from public.account_roles where user_id = ${u} order by role`).map((r) => r.role);
  assert.deepEqual(await roles(SAM), ["venue_staff"]);
  assert.equal(ok(await changeMember(store, { venueId: venue.id, userId: OWNER, memberId: SAM, role: null })), null);
  assert.deepEqual(await roles(SAM), []);
  assert.deepEqual(ok(await myVenues(store, { userId: SAM })).venues, []);
  // The last owner stays.
  assert.equal((await changeMember(store, { venueId: venue.id, userId: OWNER, memberId: OWNER, role: null })).ok, false);

  // The audit log has every step, with the server's caller as the actor and no email anywhere.
  const audit = await owner`select actor::text as actor, subject::text as subject, action, detail::text as detail from public.audit_log order by id`;
  const actions = audit.map((a) => a.action);
  for (const a of ["venue.joined", "venue.invited", "venue.invite_cancelled", "role.granted", "venue.role_changed", "venue.left", "role.revoked"]) {
    assert.ok(actions.includes(a), `${a} in ${actions.join(", ")}`);
  }
  assert.ok(audit.filter((a) => a.action === "venue.left").every((a) => a.actor === OWNER && a.subject === SAM));
  assert.ok(audit.filter((a) => a.action === "venue.joined" && a.subject === SAM).every((a) => a.actor === SAM));
  assert.ok(!audit.some((a) => /@/.test(a.detail)), "no email in the audit log");
  await owner.end();
});

test("an email invite is refused to another sign-in on the old Data API path and in server_invite_accept", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresStore({ host: dir, port, user: "runout_server", database: "staff" });
  const owner = postgres({ host: dir, port, user: "postgres", database: "staff", max: 1, onnotice: () => {} });
  const server = postgres({ host: dir, port, user: "runout_server", database: "staff", max: 1, onnotice: () => {} });
  const now = Date.now();
  try {
    const venue = ok(await createVenue(store, { userId: OWNER, name: "Guarded Hall", timezone: "America/Toronto" })).venue;
    const sent = ok(await invite(store, { venueId: venue.id, userId: OWNER, role: "manager", email: "sam@example.com", now }));
    /** venue.accept_invite as the Data API runs it: role authenticated, auth.uid() = as. */
    const oldAccept = (as: string) =>
      owner.begin(async (tx) => {
        await tx`select set_config('request.jwt.claim.sub', ${as}, true)`;
        await tx`set local role authenticated`;
        return (await tx`select venue.accept_invite(${sent.token})::text as r`)[0].r as string;
      });
    const staffOf = async (u: string) =>
      (await owner`select role from venue.staff where venue_id = ${venue.id}::uuid and user_id = ${u}::uuid`).map((r) => r.role);

    // Eve has the link but signs in with another address: both paths refuse, nothing is written.
    await assert.rejects(oldAccept(EVE), /different email address/);
    await assert.rejects(server`select public.server_invite_accept(${sent.inviteId}::uuid, ${EVE}::uuid, now())`, /different email address/);
    assert.deepEqual(await staffOf(EVE), []);
    assert.equal((await owner`select accepted_at from venue.invites where id = ${sent.inviteId}::uuid`)[0].accepted_at, null);

    // Sam, whose sign-in has the address (stored in another case), takes it on the old path.
    assert.equal(await oldAccept(SAM), venue.id);
    assert.deepEqual(await staffOf(SAM), ["manager"]);
  } finally {
    await server.end();
    await owner.end();
  }
});
