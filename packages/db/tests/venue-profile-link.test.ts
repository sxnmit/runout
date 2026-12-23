// Migrations 0191 to 0193 (#344) on PGlite, with Supabase's default grants: a
// hall page (venue_profiles) links to the venue account (venue.venues) that
// owns its membership plans. Only the server's function sets the link; the
// Data API and the server's login can't write the column. The link belongs to
// the venue account: the hall's owner (or an admin) who is also an OWNER of the
// venue account links it; an owner of the linked account clears it, on any
// hall page; one venue account backs at most one hall (linking it to a second
// one moves it).
// Real races for the same function run on Postgres 16 in
// packages/api/tests/venue-finder-postgres.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDatabase, pgliteStore } from "../src/local.ts";
import type { VenueProfileWrite } from "../src/venue-finder-store.ts";

const STAFF = "00000000-0000-4000-8000-0000000002a1";
const OTHER = "00000000-0000-4000-8000-0000000002b2";
const ADMIN = "00000000-0000-4000-8000-0000000002c3";
const CLERK = "00000000-0000-4000-8000-0000000002d4";
const HALL = "00000000-0000-4000-8000-00000000a191";
const SECOND = "00000000-0000-4000-8000-00000000b191";
const NOBODY = "00000000-0000-4000-8000-000000000000";
const NOW = new Date("2026-12-23T12:00:00Z");

const doc = (over: Partial<VenueProfileWrite> = {}): VenueProfileWrite => ({
  name: "Shy Lounge",
  addressLine: "1 King St W",
  city: "Toronto",
  cityKey: "toronto",
  region: "ON",
  postalCode: "M5H 1A1",
  country: "CA",
  latitude: 43.6487,
  longitude: -79.3774,
  timezone: "America/Toronto",
  hours: [null, null, null, null, null, null, null],
  tables: { "9ft": 6 },
  photos: [],
  phone: "",
  email: "",
  website: "",
  about: "",
  ...over,
});

/** STAFF owns venue account HALL; OTHER manages it; CLERK is plain staff there; SECOND is OTHER's own account. */
async function database() {
  const db = await freshDatabase();
  await db.exec(`
    insert into auth.users (id) values ('${STAFF}'), ('${OTHER}'), ('${ADMIN}'), ('${CLERK}');
    insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam'), ('${OTHER}', 'Oli'), ('${ADMIN}', 'Ada'), ('${CLERK}', 'Cal');
    insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff'), ('${OTHER}', 'venue_staff'), ('${ADMIN}', 'admin')
      on conflict do nothing;
    insert into venue.venues (id, name, timezone) values ('${HALL}', 'Shy Lounge (room)', 'America/Toronto'), ('${SECOND}', 'Oli''s Room', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values
      ('${HALL}', '${STAFF}', 'owner'), ('${HALL}', '${OTHER}', 'manager'), ('${HALL}', '${CLERK}', 'staff'), ('${SECOND}', '${OTHER}', 'owner');
  `);
  return db;
}

test("every hall starts unlinked, and nobody but the server's function writes the link", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.equal((await v.get(id, NOW))?.venueId, null);
  assert.equal((await v.findInCity("toronto", NOW, 10))[0].venueId, null);
  for (const role of ["anon", "authenticated", "runout_server"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query(`update public.venue_profiles set venue_id = '${HALL}'`), /permission denied/, role);
    await assert.rejects(db.query("select venue_id from public.venue_profiles"), /permission denied/, role);
  }
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query(`select public.server_venue_profile_link('${STAFF}', '${id}', '${HALL}')`), /permission denied/, role);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ rls: boolean; nullable: string }>(
    `select c.relrowsecurity as rls, a.is_nullable as nullable from pg_class c
       join information_schema.columns a on a.table_schema = 'public' and a.table_name = c.relname and a.column_name = 'venue_id'
      where c.relname = 'venue_profiles'`,
  );
  assert.deepEqual(rows, [{ rls: true, nullable: "YES" }]);
});

test("the hall's owner who owns the venue account links it; the link shows on the page and in the finder", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.equal(await v.accountRole(HALL, STAFF), "owner");
  assert.equal(await v.accountRole(HALL, ADMIN), null);
  assert.equal(await v.link(STAFF, id, HALL), "linked");
  assert.equal((await v.get(id, NOW))?.venueId, HALL);
  assert.equal((await v.findInCity("toronto", NOW, 10))[0].venueId, HALL);
  assert.equal((await v.findNear(43.6487, -79.3774, 5, NOW, 10))[0].venueId, HALL);
  assert.equal((await v.owned(STAFF))[0].venueId, HALL);
  // Linking it again is fine; editing the profile keeps the link.
  assert.equal(await v.link(STAFF, id, HALL), "linked");
  assert.equal(await v.update(STAFF, id, doc({ name: "Shy Lounge & Bar" })), true);
  assert.equal((await v.get(id, NOW))?.venueId, HALL);
});

test("managers, plain staff, outsiders and admins who don't own the account can't link; only the hall's owner or an admin may try", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  // STAFF owns the hall page but isn't on SECOND's staff.
  assert.equal(await v.link(STAFF, id, SECOND), "not-owner");
  // A manager of the account who owns a hall page can't link it.
  const managed = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  assert.equal(await v.link(OTHER, managed, HALL), "not-owner");
  // An admin may change any hall page but holds no role on HALL.
  assert.equal(await v.link(ADMIN, id, HALL), "not-owner");
  // Someone who doesn't own the hall page: the bug guard refuses before anything else.
  await assert.rejects(v.link(OTHER, id, SECOND), /owner or an admin/);
  await assert.rejects(v.link(CLERK, id, HALL), /owner or an admin/);
  // A plain staff member who owns a hall page still can't link the account.
  await db.exec(`insert into public.account_roles (user_id, role) values ('${CLERK}', 'venue_staff') on conflict do nothing`);
  const clerks = await v.create(CLERK, doc({ name: "Cal's" }), 10);
  assert.equal(await v.link(CLERK, clerks, HALL), "not-owner");
  // The hall's owner loses venue staff (the account role): no link, as for any change.
  await db.exec(`delete from public.account_roles where user_id = '${STAFF}'`);
  await assert.rejects(v.link(STAFF, id, HALL), /owner or an admin/);
  assert.equal((await v.get(id, NOW))?.venueId, null);
  // An admin who also owns the account may link it; a manager admin may not.
  await db.exec(`insert into venue.staff (venue_id, user_id, role) values ('${HALL}', '${ADMIN}', 'manager')`);
  assert.equal(await v.link(ADMIN, id, HALL), "not-owner");
  await db.exec(`update venue.staff set role = 'owner' where venue_id = '${HALL}' and user_id = '${ADMIN}'`);
  assert.equal(await v.link(ADMIN, id, HALL), "linked");
});

test("one venue account backs one hall page: its owner linking a second page moves it; unknown ids answer plainly", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const first = await v.create(STAFF, doc(), 10);
  const second = await v.create(STAFF, doc({ name: "Shy Lounge 2" }), 10);
  assert.equal(await v.link(STAFF, first, HALL), "linked");
  // The unique index backs the function: a direct write is refused.
  await assert.rejects(db.query(`update public.venue_profiles set venue_id = '${HALL}' where id = '${second}'`), /unique|duplicate/);
  assert.equal(await v.link(STAFF, second, HALL), "linked");
  assert.equal((await v.get(first, NOW))?.venueId, null);
  assert.equal((await v.get(second, NOW))?.venueId, HALL);
  // Even from a hall page someone else owns.
  const olis = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  await db.exec(`update venue.staff set role = 'owner' where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  assert.equal(await v.link(OTHER, olis, HALL), "linked");
  assert.equal((await v.get(second, NOW))?.venueId, null);
  assert.equal(await v.link(STAFF, second, NOBODY), "no-venue");
  assert.equal(await v.link(STAFF, NOBODY, HALL), "no-profile");
  assert.equal(await v.link(STAFF, NOBODY, null), "no-profile");
});

test("the link belongs to the account: a removed member can't keep changing it, any owner of the account clears it from a hall page they don't own", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  // OTHER is made an owner of HALL, links it to OTHER's own hall page, then is removed.
  await db.exec(`update venue.staff set role = 'owner' where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  const id = await v.create(OTHER, doc(), 10);
  assert.equal(await v.link(OTHER, id, HALL), "linked");
  await db.exec(`delete from venue.staff where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  // Still venue staff through SECOND, so still the hall page's owner, but they can't swap in another account or re-link it.
  assert.equal(await v.link(OTHER, id, SECOND), "held");
  assert.equal(await v.link(OTHER, id, HALL), "not-owner");
  assert.equal((await v.get(id, NOW))?.venueId, HALL);
  // A manager or plain staff of the account who doesn't own the hall page can't clear it.
  await db.exec(`insert into public.account_roles (user_id, role) values ('${CLERK}', 'venue_staff') on conflict do nothing`);
  assert.equal(await v.link(CLERK, id, null), "held");
  // STAFF, the account's owner, doesn't own the hall page and clears it there. Theirs, so nothing is logged.
  assert.equal(await v.link(STAFF, id, null), "unlinked");
  assert.equal((await v.get(id, NOW))?.venueId, null);
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'venue.profile_unlinked'");
  assert.equal(rows[0].n, 0);
  // Clearing nothing is a no-op for anyone.
  assert.equal(await v.link(CLERK, id, null), "unlinked");
});

test("0193: the hall page's owner (venue staff role or not) and an admin clear a link to an account they don't own; each clear is logged", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const audit = async () =>
    (await db.query<{ actor: string; subject: string | null; detail: Record<string, string> }>(
      "select actor, subject, detail from public.audit_log where action = 'venue.profile_unlinked' order by id",
    )).rows;
  // OTHER, an owner of HALL then removed from it, clears HALL off their own page.
  await db.exec(`update venue.staff set role = 'owner' where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  const id = await v.create(OTHER, doc(), 10);
  assert.equal(await v.link(OTHER, id, HALL), "linked");
  await db.exec(`delete from venue.staff where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  assert.equal(await v.link(OTHER, id, null), "unlinked");
  assert.equal((await v.get(id, NOW))?.venueId, null);
  assert.deepEqual(await audit(), [{ actor: OTHER, subject: null, detail: { profileId: id, venueId: HALL, by: "hall-owner" } }]);
  // Without the venue staff role (removed from every account), the hall page's owner still clears it.
  await db.exec(`
    update public.venue_profiles set venue_id = '${HALL}' where id = '${id}';
    insert into venue.staff (venue_id, user_id, role) values ('${SECOND}', '${STAFF}', 'owner') on conflict do nothing;
    delete from venue.staff where venue_id = '${SECOND}' and user_id = '${OTHER}';
  `);
  await db.exec(`delete from public.account_roles where user_id = '${OTHER}' and role = 'venue_staff'`);
  await assert.rejects(v.link(OTHER, id, SECOND), /owner or an admin/);
  assert.equal(await v.link(OTHER, id, null), "unlinked");
  // An admin who holds no role on the account (or only manager) clears any hall page, hidden too.
  await db.exec(`
    update public.venue_profiles set venue_id = '${HALL}', hidden = true where id = '${id}';
    insert into venue.staff (venue_id, user_id, role) values ('${HALL}', '${ADMIN}', 'manager');
  `);
  assert.equal(await v.link(ADMIN, id, null), "unlinked");
  assert.equal((await v.get(id, NOW))?.venueId, null);
  assert.deepEqual(
    (await audit()).map((a) => [a.actor, a.detail.by, a.detail.venueId]),
    [
      [OTHER, "hall-owner", HALL],
      [OTHER, "hall-owner", HALL],
      [ADMIN, "admin", HALL],
    ],
  );
  // Nothing linked: no entry.
  assert.equal(await v.link(ADMIN, id, null), "unlinked");
  assert.equal((await audit()).length, 3);
});

test("0193: owning a different hall page doesn't let you clear this one, and only a real admin counts as one", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const audit = async () =>
    (await db.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'venue.profile_unlinked'")).rows[0].n;
  // STAFF owns hall page A and links HALL to it. OTHER owns hall page B (and account SECOND).
  const a = await v.create(STAFF, doc(), 10);
  const b = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  assert.equal(await v.link(STAFF, a, HALL), "linked");
  assert.equal(await v.link(OTHER, b, SECOND), "linked");
  // As HALL's manager, then with no role on HALL at all: OTHER can't clear A.
  assert.equal(await v.link(OTHER, a, null), "held");
  await db.exec(`delete from venue.staff where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  assert.equal(await v.link(OTHER, a, null), "held");
  // A hidden A changes nothing.
  await db.exec(`update public.venue_profiles set hidden = true where id = '${a}'`);
  assert.equal(await v.link(OTHER, a, null), "held");
  assert.equal((await v.get(a, NOW))?.venueId, HALL);
  assert.equal((await v.get(b, NOW))?.venueId, SECOND);
  assert.equal(await audit(), 0);
  // A co-owner of B (venue_profile_owners on B only) is no owner of A either.
  await db.exec(`insert into public.venue_profile_owners (venue_id, user_id) values ('${b}', '${CLERK}')`);
  assert.equal(await v.link(CLERK, a, null), "held");
  assert.equal((await v.get(a, NOW))?.venueId, HALL);
  assert.equal(await audit(), 0);
  // Made an admin, OTHER clears it, logged as the admin's.
  await db.exec(`insert into public.account_roles (user_id, role) values ('${OTHER}', 'admin')`);
  assert.equal(await v.link(OTHER, a, null), "unlinked");
  assert.equal((await v.get(a, NOW))?.venueId, null);
  const { rows } = await db.query<{ actor: string; detail: Record<string, string> }>(
    "select actor, detail from public.audit_log where action = 'venue.profile_unlinked'",
  );
  assert.deepEqual(rows, [{ actor: OTHER, detail: { profileId: a, venueId: HALL, by: "admin" } }]);
});

test("owner on both accounts changes the link from one to the other", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  await db.exec(`insert into venue.staff (venue_id, user_id, role) values ('${SECOND}', '${STAFF}', 'owner')`);
  const id = await v.create(STAFF, doc(), 10);
  assert.equal(await v.link(STAFF, id, HALL), "linked");
  assert.equal(await v.link(STAFF, id, SECOND), "linked");
  assert.equal((await v.get(id, NOW))?.venueId, SECOND);
  // Not an owner of the current one any more: held.
  await db.exec(`delete from venue.staff where venue_id = '${SECOND}' and user_id = '${STAFF}'`);
  assert.equal(await v.link(STAFF, id, HALL), "held");
  assert.equal(await v.link(OTHER, id, null), "unlinked");
});

test("deleting the venue account clears the link; deleting the hall page leaves the account", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const a = await v.create(STAFF, doc(), 10);
  const b = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  assert.equal(await v.link(STAFF, a, HALL), "linked");
  assert.equal(await v.link(OTHER, b, SECOND), "linked");
  await db.exec(`delete from venue.venues where id = '${HALL}'`);
  assert.equal((await v.get(a, NOW))?.venueId, null);
  assert.equal(await v.delete(OTHER, b), true);
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from venue.venues where id = '${SECOND}'`);
  assert.equal(rows[0].n, 1);
});

test("running 0191, 0192 and 0193 again changes nothing and keeps the links and 0193's rule", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  const olis = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  assert.equal(await v.link(STAFF, id, HALL), "linked");
  for (const f of ["0191_venue_profile_link.sql", "0192_venue_profile_link_owners.sql", "0193_venue_profile_link_recovery.sql", "0193_venue_profile_link_recovery.sql"]) {
    await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8"));
  }
  assert.equal((await v.get(id, NOW))?.venueId, HALL);
  assert.equal(await v.link(OTHER, olis, HALL), "not-owner");
  // 0193's rule: an admin clears it, logged.
  assert.equal(await v.link(ADMIN, id, null), "unlinked");
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'venue.profile_unlinked'");
  assert.equal(rows[0].n, 1);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query(`select public.server_venue_profile_link('${STAFF}', '${id}', null)`), /permission denied/, role);
  }
  await db.exec("reset role");
});
