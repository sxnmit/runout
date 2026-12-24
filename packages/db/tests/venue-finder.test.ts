// Migration 0190 (venue finder) on PGlite, with Supabase's default grants:
// nobody but the server's functions reaches the tables, each store call does
// what it says, the owner-or-admin guard holds, the finder's distance matches
// the domain's, hidden venues drop out, and deletes clean up. The same calls
// run on real Postgres 16 in packages/api/tests/venue-finder-postgres.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { distanceKm } from "@runout/domain/venue-finder";
import { freshDatabase, migrationOrder, pgliteStore } from "../src/local.ts";
import type { VenueProfileWrite } from "../src/venue-finder-store.ts";

const STAFF = "00000000-0000-4000-8000-0000000001a1";
const OTHER = "00000000-0000-4000-8000-0000000001b2";
const ADMIN = "00000000-0000-4000-8000-0000000001c3";
const PLAYER = "00000000-0000-4000-8000-0000000001d4";
const NOW = new Date("2026-12-17T12:00:00Z");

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
  hours: [null, { open: "12:00", close: "23:00" }, null, null, { open: "18:00", close: "02:00" }, null, null],
  tables: { "9ft": 6, "8ft": 0, "7ft": 2, bar_box: 0 },
  photos: ["https://example.com/a.jpg"],
  phone: "416 555 0100",
  email: "desk@example.com",
  website: "https://example.com",
  about: "Nine-ball every Friday.",
  ...over,
});

async function database() {
  const db = await freshDatabase();
  await db.exec(`
    insert into auth.users (id) values ('${STAFF}'), ('${OTHER}'), ('${ADMIN}'), ('${PLAYER}');
    insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam'), ('${OTHER}', 'Oli'), ('${ADMIN}', 'Ada'), ('${PLAYER}', 'Pat');
    insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff'), ('${OTHER}', 'venue_staff'), ('${ADMIN}', 'admin');
  `);
  return db;
}

test("0190 is its own block after 0180's: it may follow any lower number", () => {
  assert.deepEqual(migrationOrder(["0001_a.sql", "0190_venue_profiles.sql"], []), ["0001_a.sql", "0190_venue_profiles.sql"]);
  assert.deepEqual(migrationOrder(["0001_a.sql", "0180_m.sql", "0181_n.sql", "0190_v.sql", "0191_w.sql"], []).length, 5);
  assert.throws(() => migrationOrder(["0001_a.sql", "0190_v.sql", "0192_w.sql"], []), /0191 is missing/);
});

test("the tables are closed to the Data API; only the server's functions run", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    for (const table of ["venue_profiles", "venue_profile_owners", "venue_events"]) {
      await assert.rejects(db.query(`select * from public.${table}`), /permission denied/, `${role} ${table}`);
    }
    await assert.rejects(db.query("select public.server_venue_find_city('toronto', now(), 10)"), /permission denied/, role);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ rls: boolean }>(
    "select bool_and(relrowsecurity) as rls from pg_class where relname in ('venue_profiles', 'venue_profile_owners', 'venue_events')",
  );
  assert.equal(rows[0].rls, true);
});

test("venue staff list a venue, edit it, and find it by city and by distance", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.match(id, /^[0-9a-f-]{36}$/);
  const near = await v.create(STAFF, doc({ name: "Hamilton Cue", city: "Hamilton", cityKey: "hamilton", latitude: 43.2557, longitude: -79.8711 }), 10);
  await v.create(STAFF, doc({ name: "No Coordinates Pool", latitude: null, longitude: null }), 10);

  const got = await v.get(id, NOW);
  assert.ok(got);
  assert.equal(got.name, "Shy Lounge");
  assert.deepEqual(got.owners, [STAFF]);
  assert.deepEqual(got.hours[4], { open: "18:00", close: "02:00" });
  assert.equal(got.hours[0], null);
  assert.equal(got.tables["9ft"], 6);
  assert.deepEqual(got.photos, ["https://example.com/a.jpg"]);
  assert.equal(got.latitude, 43.6487);
  assert.equal(await v.get("00000000-0000-4000-8000-000000000000", NOW), null);

  const city = await v.findInCity("toronto", NOW, 20);
  assert.deepEqual(city.map((r) => r.name), ["No Coordinates Pool", "Shy Lounge"]);
  assert.equal(city[0].distanceKm, null);

  const from = { latitude: 43.6532, longitude: -79.3832 };
  const close = await v.findNear(from.latitude, from.longitude, 25, NOW, 20);
  assert.deepEqual(close.map((r) => r.name), ["Shy Lounge"]);
  const wide = await v.findNear(from.latitude, from.longitude, 100, NOW, 20);
  assert.deepEqual(wide.map((r) => r.id), [id, near]);
  // The SQL distance is the domain's, to the 2 decimals it is rounded to.
  assert.ok(Math.abs((wide[1].distanceKm ?? 0) - distanceKm(from, { latitude: 43.2557, longitude: -79.8711 })) < 0.01);

  assert.equal(await v.update(STAFF, id, doc({ name: "Shy Lounge & Bar", city: "North York", cityKey: "north york" })), true);
  assert.equal((await v.get(id, NOW))?.name, "Shy Lounge & Bar");
  assert.deepEqual((await v.findInCity("north york", NOW, 20)).map((r) => r.id), [id]);
  assert.deepEqual((await v.owned(STAFF)).map((r) => r.name), ["Hamilton Cue", "No Coordinates Pool", "Shy Lounge & Bar"]);
  assert.deepEqual(await v.owned(OTHER), []);
  assert.equal(await v.update(STAFF, "00000000-0000-4000-8000-000000000000", doc()), false);
});

test("only the owner (still venue staff) or an admin changes a venue; listing needs venue staff; owned venues are capped", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  await assert.rejects(v.create(PLAYER, doc(), 10), /only venue staff/);
  await assert.rejects(v.create(ADMIN, doc(), 10), /only venue staff/);
  const id = await v.create(STAFF, doc(), 10);
  await assert.rejects(v.update(OTHER, id, doc({ name: "Taken" })), /owner or an admin/);
  await assert.rejects(v.setHidden(PLAYER, id, true), /owner or an admin/);
  await assert.rejects(v.delete(OTHER, id), /owner or an admin/);
  await assert.rejects(v.addEvent(OTHER, id, { title: "x", startsAt: "2026-12-18T23:00:00Z", endsAt: null, eventId: null, note: "" }, NOW, 50), /owner or an admin/);
  assert.equal(await v.update(ADMIN, id, doc({ name: "Fixed by admin" })), true);
  // The owner loses venue staff: no more changes.
  await db.exec(`delete from public.account_roles where user_id = '${STAFF}'`);
  await assert.rejects(v.update(STAFF, id, doc()), /owner or an admin/);
  await db.exec(`insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff')`);
  assert.match(await v.create(STAFF, doc(), 2), /^[0-9a-f-]{36}$/);
  assert.equal(await v.create(STAFF, doc(), 2), "too-many");
});

test("hidden venues leave the finder but stay with their owner; delete takes events and owners with it", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.equal(await v.setHidden(STAFF, id, true), true);
  assert.deepEqual(await v.findInCity("toronto", NOW, 20), []);
  assert.deepEqual(await v.findNear(43.6532, -79.3832, 25, NOW, 20), []);
  assert.equal((await v.get(id, NOW))?.hidden, true);
  assert.equal((await v.owned(STAFF))[0].hidden, true);
  assert.equal(await v.setHidden(ADMIN, id, false), true);
  assert.equal((await v.findInCity("toronto", NOW, 20)).length, 1);

  const ev = await v.addEvent(STAFF, id, { title: "Friday 9-ball", startsAt: "2026-12-18T23:00:00Z", endsAt: null, eventId: "abc123", note: "" }, NOW, 50);
  assert.match(ev, /^[0-9a-f-]{36}$/);
  assert.equal(await v.delete(STAFF, id), true);
  assert.equal(await v.get(id, NOW), null);
  assert.equal(await v.delete(STAFF, id), false);
  const { rows } = await db.query<{ n: number }>("select (select count(*) from public.venue_events)::int + (select count(*) from public.venue_profile_owners)::int as n");
  assert.equal(rows[0].n, 0);
});

test("events: upcoming only, in start order, capped, past ones cleared; removing one", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  const e = (title: string, startsAt: string, endsAt: string | null = null) => ({ title, startsAt, endsAt, eventId: null, note: "" });
  const later = await v.addEvent(STAFF, id, e("Later", "2027-01-08T23:00:00Z"), NOW, 3);
  const soon = await v.addEvent(STAFF, id, e("Soon", "2026-12-18T23:00:00Z", "2026-12-19T04:00:00Z"), NOW, 3);
  // Already running at NOW (started 2 hours ago, no end): still listed.
  await v.addEvent(STAFF, id, e("Running", "2026-12-17T10:00:00Z"), NOW, 3);
  assert.equal(await v.addEvent(STAFF, id, e("One too many", "2027-02-01T23:00:00Z"), NOW, 3), "too-many");
  const got = await v.get(id, NOW);
  assert.deepEqual(got?.events.map((x) => x.title), ["Running", "Soon", "Later"]);
  assert.equal(got?.events[1].endsAt, "2026-12-19T04:00:00.000Z");
  assert.equal((await v.findInCity("toronto", NOW, 20))[0].upcomingEvents, 3);
  // A day later "Running" is over: it drops out of upcoming.
  const tomorrow = new Date("2026-12-18T12:00:00Z");
  assert.deepEqual((await v.get(id, tomorrow))?.events.map((x) => x.title), ["Soon", "Later"]);
  assert.equal(await v.deleteEvent(STAFF, id, soon), true);
  assert.equal(await v.deleteEvent(STAFF, id, soon), false);
  assert.equal(await v.addEvent(STAFF, "00000000-0000-4000-8000-000000000000", e("x", "2027-01-08T23:00:00Z"), NOW, 3), "no-venue");
  // Events over for more than 30 days are cleared when the next one is added.
  const feb = new Date("2027-03-01T12:00:00Z");
  await v.addEvent(STAFF, id, e("March", "2027-03-05T23:00:00Z"), feb, 3);
  const { rows } = await db.query<{ title: string }>("select title from public.venue_events order by starts_at");
  assert.deepEqual(rows.map((r) => r.title), ["March"]);
  assert.ok(later);
});

test("running 0190 twice changes nothing", async () => {
  const db = await database();
  const v = pgliteStore(db).venues!;
  const id = await v.create(STAFF, doc(), 10);
  const { readFileSync } = await import("node:fs");
  await db.exec(readFileSync(new URL("../supabase/migrations/0190_venue_profiles.sql", import.meta.url), "utf8"));
  assert.equal((await v.get(id, NOW))?.name, "Shy Lounge");
});
