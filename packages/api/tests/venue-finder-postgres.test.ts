// The venue finder store on a real Postgres 16, through the same pooled
// connection the deployed server uses (postgresStore), which sends every
// parameter as text. PGlite infers parameter types, so a missing cast, or a
// list sent as a Postgres array instead of JSON, only shows here. Every venue
// finder store call is run once, with its main answers.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore, type VenueProfileWrite } from "@runout/db/server";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
const STAFF = "0b000000-0000-4000-8000-0000000000a1";
const OTHER = "0b000000-0000-4000-8000-0000000000b2";
const NOW = new Date("2026-12-17T12:00:00Z");
let cluster: Cluster | null = null;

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
  tables: { "9ft": 6, "8ft": 0, "7ft": 2, bar_box: 1 },
  photos: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
  phone: "416 555 0100",
  email: "desk@example.com",
  website: "https://example.com",
  about: "Nine-ball every Friday.",
  ...over,
});

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("ven");
  cluster.psqlFile(
    "ven",
    supabaseLike(`alter role runout_server login;
      insert into auth.users (id) values ('${STAFF}'), ('${OTHER}');
      insert into public.accounts (user_id, display_name) values ('${STAFF}', 'Sam'), ('${OTHER}', 'Oli');
      insert into public.account_roles (user_id, role) values ('${STAFF}', 'venue_staff');
      `),
  );
});
after(() => cluster?.stop());

test("every venue finder store call runs on real Postgres: casts on every parameter, lists as JSON", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresStore({ host: dir, port, user: "runout_server", database: "ven" });
  const v = store.venues!;
  const id = await v.create(STAFF, doc(), 10);
  assert.match(id, /^[0-9a-f-]{36}$/);
  const bare = await v.create(STAFF, doc({ name: "Back Room", latitude: null, longitude: null, photos: [], phone: "", website: "" }), 10);
  assert.equal(await v.create(STAFF, doc(), 2), "too-many");
  await assert.rejects(v.create(OTHER, doc(), 10), /only venue staff/);

  const got = await v.get(id, NOW);
  assert.ok(got);
  assert.deepEqual(got.photos, ["https://example.com/a.jpg", "https://example.com/b.jpg"]);
  assert.deepEqual(got.hours[4], { open: "18:00", close: "02:00" });
  assert.equal(got.tables.bar_box, 1);
  assert.equal(got.latitude, 43.6487);
  assert.deepEqual(got.owners, [STAFF]);
  assert.equal((await v.get(bare, NOW))?.latitude, null);
  assert.equal(await v.get("0b000000-0000-4000-8000-000000000000", NOW), null);

  assert.deepEqual((await v.findInCity("toronto", NOW, 20)).map((r) => r.name), ["Back Room", "Shy Lounge"]);
  const near = await v.findNear(43.6532, -79.3832, 25, NOW, 20);
  assert.deepEqual(near.map((r) => r.id), [id]);
  assert.ok((near[0].distanceKm ?? 99) < 1);
  assert.deepEqual((await v.owned(STAFF)).map((r) => r.name), ["Back Room", "Shy Lounge"]);

  assert.equal(await v.update(STAFF, id, doc({ name: "Shy Lounge & Bar", photos: [] })), true);
  assert.deepEqual((await v.get(id, NOW))?.photos, []);
  await assert.rejects(v.update(OTHER, id, doc()), /owner or an admin/);

  const ev = await v.addEvent(STAFF, id, { title: "Friday 9-ball", startsAt: "2026-12-18T23:00:00.000Z", endsAt: "2026-12-19T04:00:00.000Z", eventId: "abc123", note: "Bring a cue" }, NOW, 50);
  assert.match(ev, /^[0-9a-f-]{36}$/);
  await v.addEvent(STAFF, id, { title: "Open end", startsAt: "2026-12-20T23:00:00.000Z", endsAt: null, eventId: null, note: "" }, NOW, 50);
  const events = (await v.get(id, NOW))?.events ?? [];
  assert.deepEqual(events.map((e) => [e.title, e.startsAt, e.endsAt, e.eventId]), [
    ["Friday 9-ball", "2026-12-18T23:00:00.000Z", "2026-12-19T04:00:00.000Z", "abc123"],
    ["Open end", "2026-12-20T23:00:00.000Z", null, null],
  ]);
  assert.equal((await v.findInCity("toronto", NOW, 20)).find((r) => r.id === id)?.upcomingEvents, 2);
  assert.equal(await v.deleteEvent(STAFF, id, ev), true);

  assert.equal(await v.setHidden(STAFF, id, true), true);
  assert.deepEqual((await v.findNear(43.6532, -79.3832, 25, NOW, 20)).length, 0);
  assert.equal(await v.setHidden(STAFF, id, false), true);
  assert.equal(await v.delete(STAFF, id), true);
  assert.equal(await v.delete(STAFF, id), false);
  assert.equal(await v.get(id, NOW), null);
});
