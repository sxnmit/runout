// Migration 0191 (#344) on PGlite, with Supabase's default grants: a hall page
// (venue_profiles) links to the venue account (venue.venues) that owns its
// membership plans. Only the server's function sets the link; the Data API and
// the server's login can't write the column. The hall's owner (or an admin)
// who is also an owner or manager of the venue account links it; anyone who
// may change the hall unlinks it; one venue account backs at most one hall.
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

test("the hall's owner who owns or manages the venue account links it; the link shows on the page and in the finder", async () => {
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

  // A manager of the account who owns the hall page links too.
  const managed = await v.create(OTHER, doc({ name: "Oli's" }), 10);
  assert.equal(await v.link(OTHER, managed, SECOND), "linked");
});

test("plain staff, outsiders and admins who aren't on the account can't link; only the hall's owner or an admin may try", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  // STAFF owns the hall page but isn't on SECOND's staff.
  assert.equal(await v.link(STAFF, id, SECOND), "not-staff");
  // An admin may change any hall page but holds no role on HALL.
  assert.equal(await v.link(ADMIN, id, HALL), "not-staff");
  // Someone who doesn't own the hall page: the bug guard refuses before anything else.
  await assert.rejects(v.link(OTHER, id, HALL), /owner or an admin/);
  await assert.rejects(v.link(CLERK, id, HALL), /owner or an admin/);
  // A plain staff member who owns a hall page still can't link the account.
  await db.exec(`insert into public.account_roles (user_id, role) values ('${CLERK}', 'venue_staff') on conflict do nothing`);
  const clerks = await v.create(CLERK, doc({ name: "Cal's" }), 10);
  assert.equal(await v.link(CLERK, clerks, HALL), "not-staff");
  // The hall's owner loses venue staff (the account role): no link, as for any change.
  await db.exec(`delete from public.account_roles where user_id = '${STAFF}'`);
  await assert.rejects(v.link(STAFF, id, HALL), /owner or an admin/);
  assert.equal((await v.get(id, NOW))?.venueId, null);
  // An admin who manages the account may link it.
  await db.exec(`insert into venue.staff (venue_id, user_id, role) values ('${HALL}', '${ADMIN}', 'manager')`);
  assert.equal(await v.link(ADMIN, id, HALL), "linked");
});

test("one venue account backs one hall page; unlinking frees it; unknown ids answer plainly", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const first = await v.create(STAFF, doc(), 10);
  const second = await v.create(STAFF, doc({ name: "Shy Lounge 2" }), 10);
  assert.equal(await v.link(STAFF, first, HALL), "linked");
  assert.equal(await v.link(STAFF, second, HALL), "taken");
  // The unique index backs the function: a direct write is refused too.
  await assert.rejects(db.query(`update public.venue_profiles set venue_id = '${HALL}' where id = '${second}'`), /unique|duplicate/);
  assert.equal(await v.link(STAFF, first, null), "unlinked");
  assert.equal((await v.get(first, NOW))?.venueId, null);
  assert.equal(await v.link(STAFF, second, HALL), "linked");
  assert.equal(await v.link(STAFF, second, NOBODY), "no-venue");
  assert.equal((await v.get(second, NOW))?.venueId, HALL);
  assert.equal(await v.link(STAFF, NOBODY, HALL), "no-profile");
});

test("unlinking needs only the hall page: its owner undoes a link after leaving the account's staff", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(OTHER, doc(), 10);
  assert.equal(await v.link(OTHER, id, HALL), "linked");
  await db.exec(`delete from venue.staff where venue_id = '${HALL}' and user_id = '${OTHER}'`);
  // Still has the venue staff account role through SECOND: still the hall's owner.
  assert.equal(await v.link(OTHER, id, HALL), "not-staff");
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

test("running 0191 twice changes nothing and keeps the links", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.equal(await v.link(STAFF, id, HALL), "linked");
  await db.exec(readFileSync(new URL("../supabase/migrations/0191_venue_profile_link.sql", import.meta.url), "utf8"));
  assert.equal((await v.get(id, NOW))?.venueId, HALL);
  assert.equal(await v.link(STAFF, id, null), "unlinked");
});
