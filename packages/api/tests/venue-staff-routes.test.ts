// Venue staff management through the routes (migration 0102): the caller's
// venues, a venue's staff and open invites, invites by email, the invite
// preview, and accept by the right sign-in only. handleVenue() against
// PGlite built from the real migrations, as runout_server, with tokens
// signed the way Supabase signs them. The stand-in auth.users gets an email
// column here, as Supabase's has.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { ALREADY_ON_STAFF, INVITE_EMAIL_MESSAGE, INVITE_REFUSALS, NOT_STAFF } from "@runout/domain/venue-access";
import { handleVenue, isVenuePath, type VenueDeps, type VenueRequestLog } from "../src/server/index.ts";
import type { ApiError, InviteReply, MyVenuesReply, PeekInviteReply, StaffListReply } from "../src/contract.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const OWNER = "00000000-0000-4000-8000-0000000000a1";
const SAM = "00000000-0000-4000-8000-0000000000a2";
const EVE = "00000000-0000-4000-8000-0000000000a3";
const START = Date.parse("2026-12-17T15:00:00Z");

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "ES256", use: "sig" };
  return { key: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

const token = (user: string, at: number) => {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "k", typ: "JWT" })
    .sign(keys.key);
};

type Sent<T> = { status: number; data: T; error?: ApiError };

async function setup() {
  const pg = await freshDatabase();
  await pg.exec("alter table auth.users add column if not exists email text");
  await pg.query("insert into auth.users (id, email) values ($1, 'owner@example.com'), ($2, 'Sam@Example.com'), ($3, 'eve@example.com')", [OWNER, SAM, EVE]);
  await pg.query("insert into public.accounts (user_id, display_name) values ($1, 'Olu'), ($2, 'Sam')", [OWNER, SAM]);
  let clock = START;
  const logs: VenueRequestLog[] = [];
  const deps: VenueDeps = {
    store: pgliteStore(pg),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
  };
  const as = async <T>(user: string, method: string, path: string, body?: unknown): Promise<Sent<T>> => {
    const headers: Record<string, string> = { authorization: `Bearer ${await token(user, clock)}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await handleVenue(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    const json = (await response.json()) as { data?: T; error?: ApiError };
    return { status: response.status, data: json.data as T, error: json.error };
  };
  const rows = async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows;
  return { pg, as, rows, logs, tick: (ms: number) => (clock += ms) };
}

type Env = Awaited<ReturnType<typeof setup>>;

async function venue(env: Env) {
  const made = await env.as<{ venue: { id: string } }>(OWNER, "POST", "/api/v1/venues", { name: "Shy Lounge", timezone: "America/Toronto" });
  assert.equal(made.status, 200, JSON.stringify(made.error));
  return made.data.venue.id;
}

const inviteBy = (env: Env, id: string, email: string, role = "staff") => env.as<InviteReply>(OWNER, "POST", `/api/v1/venues/${id}/invites`, { role, email });

test("isVenuePath: the venue and invite routes, nothing else", () => {
  for (const p of ["/api/v1/venues", "/api/v1/venues/", "/api/v1/venues/x/staff", "/api/v1/venues/x/invites/y", "/api/v1/invites/accept", "/api/v1/invites/peek"]) {
    assert.equal(isVenuePath(p), true, p);
  }
  for (const p of ["/api/v1/venue-profiles", "/api/v1/account", "/api/v1/events/x", "/api/v1/invites", "/api/v1/venuesx"]) assert.equal(isVenuePath(p), false, p);
});

test("an owner invites by email, sees the open invite, and only that address's sign-in can accept", async () => {
  const env = await setup();
  const id = await venue(env);

  const bad = await inviteBy(env, id, "not an email");
  assert.equal(bad.status, 400);
  assert.deepEqual([bad.error?.message, bad.error?.fields?.[0]?.path], [INVITE_EMAIL_MESSAGE, "email"]);
  const missingRole = await env.as(OWNER, "POST", `/api/v1/venues/${id}/invites`, { email: "sam@example.com" });
  assert.equal(missingRole.status, 400);

  const first = await inviteBy(env, id, "  SAM@example.com ");
  assert.equal(first.status, 200);
  assert.equal(first.data.email, "sam@example.com");
  assert.match(first.data.token, /^[A-Za-z0-9_-]{43}$/);
  const second = await inviteBy(env, id, "sam@example.com", "manager");
  const listed = await env.as<StaffListReply>(OWNER, "GET", `/api/v1/venues/${id}/staff`);
  assert.equal(listed.status, 200);
  assert.deepEqual(
    listed.data.invites.map((i) => [i.inviteId, i.email, i.role, i.expired]),
    [[second.data.inviteId, "sam@example.com", "manager", false]],
    "a new invite to the same address replaces the open one",
  );
  assert.deepEqual(listed.data.staff, [{ userId: OWNER, role: "owner", displayName: "Olu", email: "owner@example.com", joinedAt: listed.data.staff[0].joinedAt, you: true }]);

  // The replaced link names nothing now, the same answer as a made-up one.
  const old = await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: first.data.token });
  assert.deepEqual(old.data, { state: "not-valid", message: INVITE_REFUSALS["not-valid"] });
  assert.deepEqual((await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: "x".repeat(43) })).data, old.data);
  assert.deepEqual((await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: "short" })).data, old.data);

  // Eve has the link but not the address.
  const evePeek = await env.as<PeekInviteReply>(EVE, "POST", "/api/v1/invites/peek", { token: second.data.token });
  assert.deepEqual(evePeek.data, { state: "wrong-email", venueName: "Shy Lounge", role: "manager", message: INVITE_REFUSALS["wrong-email"] });
  const eveTry = await env.as(EVE, "POST", "/api/v1/invites/accept", { token: second.data.token });
  assert.equal(eveTry.status, 422);
  assert.equal(eveTry.error?.message, INVITE_REFUSALS["wrong-email"]);

  // Sam's sign-in has the address (in another case): open, then joined, then used.
  assert.deepEqual((await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: second.data.token })).data, {
    state: "open",
    venueName: "Shy Lounge",
    role: "manager",
    message: null,
  });
  const joined = await env.as(SAM, "POST", "/api/v1/invites/accept", { token: second.data.token });
  assert.deepEqual([joined.status, joined.data], [200, { venueId: id, role: "manager" }]);
  assert.equal((await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: second.data.token })).data.state, "used");
  assert.deepEqual((await env.as<MyVenuesReply>(SAM, "GET", "/api/v1/venues")).data.venues, [{ venueId: id, name: "Shy Lounge", role: "manager" }]);
  assert.deepEqual(await env.rows("select role from public.account_roles where user_id = $1", [SAM]), [{ role: "venue_staff" }]);

  // Inviting Sam's address again is refused: they're on the staff.
  const again = await inviteBy(env, id, "sam@example.com");
  assert.deepEqual([again.status, again.error?.message, again.error?.fields?.[0]?.path], [422, ALREADY_ON_STAFF, "email"]);

  // No route log line carries a token or an email.
  assert.ok(!JSON.stringify(env.logs).includes(second.data.token));
  assert.ok(!/@/.test(JSON.stringify(env.logs)));
});

test("a manager sees the staff without emails or invites; someone off the staff sees nothing", async () => {
  const env = await setup();
  const id = await venue(env);
  const inv = await inviteBy(env, id, "sam@example.com", "manager");
  await env.as(SAM, "POST", "/api/v1/invites/accept", { token: inv.data.token });
  await inviteBy(env, id, "someone@example.com");

  const asSam = await env.as<StaffListReply>(SAM, "GET", `/api/v1/venues/${id}/staff`);
  assert.equal(asSam.status, 200);
  assert.equal(asSam.data.role, "manager");
  assert.deepEqual(asSam.data.invites, []);
  assert.deepEqual(asSam.data.staff.map((s) => [s.displayName, s.role, s.email, s.you]), [["Olu", "owner", null, false], ["Sam", "manager", null, true]]);

  for (const path of [`/api/v1/venues/${id}/staff`, "/api/v1/venues/00000000-0000-4000-8000-000000000999/staff", "/api/v1/venues/not-a-uuid/staff"]) {
    const eve = await env.as(EVE, "GET", path);
    assert.deepEqual([eve.status, eve.error?.message], [403, NOT_STAFF], path);
  }
  assert.deepEqual((await env.as<MyVenuesReply>(EVE, "GET", "/api/v1/venues")).data.venues, []);
  assert.equal((await env.as(OWNER, "PUT", `/api/v1/venues/${id}/staff`)).status, 404);
  // A manager can't invite or change roles.
  assert.equal((await env.as(SAM, "POST", `/api/v1/venues/${id}/invites`, { role: "staff", email: "x@example.com" })).status, 403);
  assert.equal((await env.as(SAM, "PATCH", `/api/v1/venues/${id}/staff/${OWNER}`, { role: "staff" })).status, 403);
});

test("expired invites show as expired; role changes and removals follow into the account role and the audit log", async () => {
  const env = await setup();
  const id = await venue(env);
  const inv = await inviteBy(env, id, "sam@example.com");
  await env.as(SAM, "POST", "/api/v1/invites/accept", { token: inv.data.token });
  const stale = await inviteBy(env, id, "late@example.com");
  env.tick(8 * 24 * 60 * 60 * 1000);
  const tokenNow = await env.as<StaffListReply>(OWNER, "GET", `/api/v1/venues/${id}/staff`);
  assert.deepEqual(tokenNow.data.invites.map((i) => [i.inviteId, i.expired]), [[stale.data.inviteId, true]]);
  assert.equal((await env.as<PeekInviteReply>(SAM, "POST", "/api/v1/invites/peek", { token: stale.data.token })).data.state, "expired");
  assert.equal((await env.as(OWNER, "DELETE", `/api/v1/venues/${id}/invites/${stale.data.inviteId}`)).status, 200);

  assert.equal((await env.as(OWNER, "PATCH", `/api/v1/venues/${id}/staff/${SAM}`, { role: "manager" })).status, 200);
  assert.equal((await env.as(OWNER, "DELETE", `/api/v1/venues/${id}/staff/${SAM}`)).status, 200);
  assert.deepEqual(await env.rows("select role from public.account_roles where user_id = $1", [SAM]), []);

  const audit = await env.rows<{ actor: string | null; subject: string | null; action: string; detail: Record<string, unknown> }>(
    "select actor::text as actor, subject::text as subject, action, detail from public.audit_log where action like 'venue.%' or detail ->> 'reason' = 'venue' order by id",
  );
  assert.deepEqual(
    audit.map((a) => [a.action, a.actor, a.subject]),
    [
      ["venue.joined", OWNER, OWNER],
      ["role.granted", OWNER, OWNER],
      ["venue.invited", OWNER, null],
      ["venue.joined", SAM, SAM],
      ["role.granted", SAM, SAM],
      ["venue.invited", OWNER, null],
      ["venue.invite_cancelled", OWNER, null],
      ["venue.role_changed", OWNER, SAM],
      ["venue.left", OWNER, SAM],
      ["role.revoked", OWNER, SAM],
    ],
  );
  assert.ok(!audit.some((a) => /@/.test(JSON.stringify(a.detail))), "ids and role names only");
});

test("an admin's venue_staff grant stays when the person leaves their last venue", async () => {
  const env = await setup();
  const id = await venue(env);
  const inv = await inviteBy(env, id, "sam@example.com");
  await env.as(SAM, "POST", "/api/v1/invites/accept", { token: inv.data.token });
  await env.pg.query("update public.account_roles set granted_by = $1 where user_id = $2 and role = 'venue_staff'", [OWNER, SAM]);
  await env.as(OWNER, "DELETE", `/api/v1/venues/${id}/staff/${SAM}`);
  assert.deepEqual(await env.rows("select role from public.account_roles where user_id = $1", [SAM]), [{ role: "venue_staff" }]);
});

test("someone who joins before making their account gets venue_staff when they make it", async () => {
  const env = await setup();
  const id = await venue(env);
  const inv = await inviteBy(env, id, "eve@example.com");
  assert.equal((await env.as(EVE, "POST", "/api/v1/invites/accept", { token: inv.data.token })).status, 200);
  assert.deepEqual(await env.rows("select role from public.account_roles where user_id = $1", [EVE]), []);
  await env.pg.query("insert into public.accounts (user_id, display_name) values ($1, 'Eve')", [EVE]);
  assert.deepEqual(await env.rows("select role from public.account_roles where user_id = $1", [EVE]), [{ role: "venue_staff" }]);
});
