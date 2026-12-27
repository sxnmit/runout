// The venue finder store on a real Postgres 16, through the same pooled
// connection the deployed server uses (postgresStore), which sends every
// parameter as text. PGlite infers parameter types, so a missing cast, or a
// list sent as a Postgres array instead of JSON, only shows here. Every venue
// finder store call is run once, with its main answers.
//
// The races at the end are 0191, 0192 and 0193's (#344): linking a hall page to the
// venue account behind its membership plans, with one connection per caller.
// A holder connection locks the venue account's row (or the hall page's)
// first, every caller is seen waiting on a lock, then the holder lets go, so
// each race is certain rather than likely (as in venue-races.test.ts).
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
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

// ---------------------------------------------------------------------------
// 0191 to 0193: linking a hall page to a venue account, raced
// ---------------------------------------------------------------------------

const MANAGER = "0b000000-0000-4000-8000-0000000000c3";
const ADMIN = "0b000000-0000-4000-8000-0000000000d4";
const ROOM = "0b000000-0000-4000-8000-00000000a191";
const ROOM2 = "0b000000-0000-4000-8000-00000000b191";
const ELSE = "0b000000-0000-4000-8000-00000000c191";
let linkDatabases = 0;

before(() => {
  if (!BIN) return;
  // A copy of "ven" before any test writes to it (roles are cluster-wide, so supabaseLike runs once).
  // STAFF owns ROOM and ROOM2, MANAGER manages ROOM and owns ELSE.
  (cluster as Cluster).createDatabase("linkbase", "ven");
  (cluster as Cluster).psqlFile(
    "linkbase",
    `insert into auth.users (id) values ('${MANAGER}'), ('${ADMIN}');
     insert into public.accounts (user_id, display_name) values ('${MANAGER}', 'Max'), ('${ADMIN}', 'Ada');
     insert into public.account_roles (user_id, role) values ('${OTHER}', 'venue_staff'), ('${MANAGER}', 'venue_staff'), ('${ADMIN}', 'admin') on conflict do nothing;
     insert into venue.venues (id, name, timezone) values ('${ROOM}', 'Race Room', 'America/Toronto'), ('${ROOM2}', 'Race Room 2', 'America/Toronto'),
       ('${ELSE}', 'Elsewhere', 'America/Toronto');
     insert into venue.staff (venue_id, user_id, role) values ('${ROOM}', '${STAFF}', 'owner'), ('${ROOM}', '${MANAGER}', 'manager'),
       ('${ROOM2}', '${STAFF}', 'owner'), ('${ELSE}', '${MANAGER}', 'owner');`,
  );
});

/** A fresh copy of linkbase, `count` callers with their own server connection (as runout_server), and an admin connection. */
function linkArena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `venue_link_${++linkDatabases}`;
  cluster?.createDatabase(database, "linkbase");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const stores = Array.from({ length: count }, () => postgresStore({ host: dir, port, user: "runout_server", database }).venues!);
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Locks a row first (the venue account's, as keep_an_owner and 0017's server_venue_lock do, by default); `run` may change things before it lets go. */
  const hold = async (lock: (sql: postgres.ReservedSql) => Promise<unknown> = (sql) => sql`select 1 from venue.venues where id = ${ROOM} for update`) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await lock(holder);
    return async (run?: (sql: postgres.ReservedSql) => Promise<unknown>) => {
      try {
        if (run) await run(holder);
        await holder`commit`;
      } finally {
        holder.release();
      }
    };
  };
  const linkOf = async (hall: string) => (await admin<{ venue_id: string | null }[]>`select venue_id from public.venue_profiles where id = ${hall}`)[0]?.venue_id ?? null;
  const promote = (user: string, venue = ROOM) => admin`update venue.staff set role = 'owner' where venue_id = ${venue} and user_id = ${user}`;
  return { admin, stores, blocked, hold, linkOf, promote };
}

test("0191/0192 on real Postgres: the server's login can't write the column, only call the function; parameters are cast", { skip }, async () => {
  const a = linkArena(1);
  const [v] = a.stores;
  const hall = await v.create(STAFF, doc(), 10);
  assert.equal(await v.accountRole(ROOM, STAFF), "owner");
  assert.equal(await v.accountRole(ROOM, OTHER), null);
  assert.equal(await v.link(STAFF, hall, ROOM), "linked");
  assert.equal((await v.get(hall, NOW))?.venueId, ROOM);
  assert.equal((await v.findInCity("toronto", NOW, 20))[0].venueId, ROOM);
  assert.equal(await v.link(STAFF, hall, ROOM2), "linked");
  assert.equal(await v.link(MANAGER, hall, null), "held");
  assert.equal(await v.link(STAFF, hall, null), "unlinked");
  const { dir, port } = cluster as Cluster;
  const server = postgres({ host: dir, port, user: "runout_server", database: `venue_link_${linkDatabases}`, max: 1, onnotice: () => {} });
  await assert.rejects(server`update public.venue_profiles set venue_id = ${ROOM}`, /permission denied/);
  await server.end();
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(
      a.admin.begin(async (tx) => {
        await tx.unsafe(`set local role ${role}`);
        await tx`update public.venue_profiles set venue_id = ${ROOM}`;
      }),
      /permission denied/,
      role,
    );
  }
  await a.admin.end();
});

test("race: the account's owner links it to two hall pages at once; they take turns, it ends on exactly one", { skip }, async () => {
  const a = linkArena(2);
  const first = await a.stores[0].create(STAFF, doc(), 10);
  const second = await a.stores[0].create(STAFF, doc({ name: "Annex" }), 10);
  const release = await a.hold();
  const racing = [a.stores[0].link(STAFF, first, ROOM), a.stores[1].link(STAFF, second, ROOM)];
  await a.blocked(2);
  await release();
  assert.deepEqual(await Promise.all(racing), ["linked", "linked"]);
  const [{ n }] = await a.admin<{ n: number }[]>`select count(*)::int as n from public.venue_profiles where venue_id = ${ROOM}`;
  assert.equal(n, 1);
  await a.admin.end();
});

test("race: a co-owner is removed from the venue account while they link it; the link waits and is refused", { skip }, async () => {
  const a = linkArena(1);
  await a.promote(MANAGER);
  const hall = await a.stores[0].create(MANAGER, doc(), 10);
  const release = await a.hold();
  const racing = a.stores[0].link(MANAGER, hall, ROOM);
  await a.blocked(1);
  // The removal commits under the holder's lock, as 0017's server_venue_remove_member would.
  await release((sql) => sql`delete from venue.staff where venue_id = ${ROOM} and user_id = ${MANAGER}`);
  assert.equal(await racing, "not-owner");
  assert.equal(await a.linkOf(hall), null);
  await a.admin.end();
});

test("race: an owner is demoted to manager while they link; refused. Promoted to owner while they wait: allowed", { skip }, async () => {
  const a = linkArena(1);
  await a.promote(MANAGER);
  const hall = await a.stores[0].create(MANAGER, doc(), 10);
  let release = await a.hold();
  let racing = a.stores[0].link(MANAGER, hall, ROOM);
  await a.blocked(1);
  await release((sql) => sql`update venue.staff set role = 'manager' where venue_id = ${ROOM} and user_id = ${MANAGER}`);
  assert.equal(await racing, "not-owner");
  assert.equal(await a.linkOf(hall), null);

  release = await a.hold();
  racing = a.stores[0].link(MANAGER, hall, ROOM);
  await a.blocked(1);
  await release((sql) => sql`update venue.staff set role = 'owner' where venue_id = ${ROOM} and user_id = ${MANAGER}`);
  assert.equal(await racing, "linked");
  assert.equal(await a.linkOf(hall), ROOM);
  await a.admin.end();
});

test("race: a co-owner who linked the account to their own hall page is removed while they move it and the other owner clears it; the account never stays on their page", { skip }, async () => {
  const a = linkArena(2);
  await a.promote(MANAGER);
  const hall = await a.stores[0].create(MANAGER, doc(), 10);
  assert.equal(await a.stores[0].link(MANAGER, hall, ROOM), "linked");
  const release = await a.hold();
  // MANAGER, about to be removed, tries to swap in their own account ELSE; STAFF, ROOM's other owner, clears it.
  const racing = [a.stores[0].link(MANAGER, hall, ELSE), a.stores[1].link(STAFF, hall, null)];
  await a.blocked(2);
  await release((sql) => sql`delete from venue.staff where venue_id = ${ROOM} and user_id = ${MANAGER}`);
  const [moved, cleared] = await Promise.all(racing);
  assert.equal(cleared, "unlinked");
  const now = await a.linkOf(hall);
  // MANAGER went first and was refused (ROOM isn't theirs now), or went second on the cleared page with their own account.
  assert.ok((moved === "held" && now === null) || (moved === "linked" && now === ELSE), `${moved} ${now}`);
  await a.admin.end();
});

test("race: the venue account is deleted while a hall links it; no-venue, and no link to a gone account", { skip }, async () => {
  const a = linkArena(1);
  const hall = await a.stores[0].create(STAFF, doc(), 10);
  const release = await a.hold();
  const racing = a.stores[0].link(STAFF, hall, ROOM);
  await a.blocked(1);
  await release((sql) => sql`delete from venue.venues where id = ${ROOM}`);
  assert.equal(await racing, "no-venue");
  assert.equal(await a.linkOf(hall), null);
  await a.admin.end();
});

test("race: re-linking or clearing a hall while its linked account is deleted: no deadlock (accounts are locked before hall pages)", { skip }, async () => {
  for (const to of [ROOM, null]) {
    const a = linkArena(1);
    await a.admin.unsafe(`alter database venue_link_${linkDatabases} set deadlock_timeout = '50ms'`);
    const hall = await a.stores[0].create(STAFF, doc(), 10);
    assert.equal(await a.stores[0].link(STAFF, hall, ROOM), "linked");
    // The holder starts the delete's own transaction: it holds the account's row, as the delete does.
    const release = await a.hold();
    const racing = a.stores[0].link(STAFF, hall, to);
    await a.blocked(1);
    // "on delete set null" needs the hall page's row: 0191's function held it here, and Postgres ended one side with 40P01.
    await release((sql) => sql`delete from venue.venues where id = ${ROOM}`);
    assert.equal(await racing, to ? "no-venue" : "unlinked", String(to));
    assert.equal(await a.linkOf(hall), null);
    const [{ n }] = await a.admin<{ n: number }[]>`select count(*)::int as n from venue.venues where id = ${ROOM}`;
    assert.equal(n, 0);
    await a.admin.end();
  }
});

test("race: the hall page's link changes while a caller waits on it; the caller starts again and checks the new link", { skip }, async () => {
  const a = linkArena(1);
  const hall = await a.stores[0].create(STAFF, doc(), 10);
  assert.equal(await a.stores[0].link(STAFF, hall, ROOM), "linked");
  // The holder changes the link to ELSE (MANAGER's) and keeps the hall page's row until it commits.
  const release = await a.hold((sql) => sql`update public.venue_profiles set venue_id = ${ELSE} where id = ${hall}`);
  // STAFF read ROOM (theirs) as the current link; under the locks it is ELSE, which isn't.
  const racing = a.stores[0].link(STAFF, hall, ROOM2);
  await a.blocked(1);
  await release();
  assert.equal(await racing, "held");
  assert.equal(await a.linkOf(hall), ELSE);
  await a.admin.end();
});

test("race: the same hall linked and unlinked at once by its owner; they take turns and the column matches the last one", { skip }, async () => {
  const a = linkArena(2);
  const hall = await a.stores[0].create(STAFF, doc(), 10);
  assert.equal(await a.stores[0].link(STAFF, hall, ROOM), "linked");
  // The holder locks the hall page's row this time, so both callers wait.
  const release = await a.hold((sql) => sql`select 1 from public.venue_profiles where id = ${hall} for update`);
  const racing = [a.stores[0].link(STAFF, hall, null), a.stores[1].link(STAFF, hall, ROOM)];
  await a.blocked(2);
  await release();
  const results = await Promise.all(racing);
  assert.deepEqual([...results].sort(), ["linked", "unlinked"]);
  const now = await a.linkOf(hall);
  assert.ok(now === null || now === ROOM);
  await a.admin.end();
});

test("race (0193): the hall page's owner is removed from the venue account while they clear it off their own page; it waits, then clears, logged", { skip }, async () => {
  const a = linkArena(1);
  await a.promote(MANAGER);
  const hall = await a.stores[0].create(MANAGER, doc(), 10);
  assert.equal(await a.stores[0].link(MANAGER, hall, ROOM), "linked");
  const release = await a.hold();
  const racing = a.stores[0].link(MANAGER, hall, null);
  await a.blocked(1);
  await release((sql) => sql`delete from venue.staff where venue_id = ${ROOM} and user_id = ${MANAGER}`);
  // 0192 answered "held" here and left ROOM's plans on MANAGER's page.
  assert.equal(await racing, "unlinked");
  assert.equal(await a.linkOf(hall), null);
  const log = await a.admin<{ actor: string; by: string }[]>`
    select actor, detail ->> 'by' as by from public.audit_log where action = 'venue.profile_unlinked'`;
  assert.deepEqual(log.map((l) => [l.actor, l.by]), [[MANAGER, "hall-owner"]]);
  await a.admin.end();
});

test("race (0193): an admin clears a hall page while the account's owner moves the account to another page; it ends on the other page only, and only a real clear is logged", { skip }, async () => {
  for (const adminFirst of [true, false]) {
    const a = linkArena(2);
    await a.promote(MANAGER);
    const hall = await a.stores[0].create(MANAGER, doc(), 10);
    const theirs = await a.stores[0].create(STAFF, doc({ name: "Annex" }), 10);
    assert.equal(await a.stores[0].link(MANAGER, hall, ROOM), "linked");
    const release = await a.hold();
    const clear = () => a.stores[0].link(ADMIN, hall, null);
    const move = () => a.stores[1].link(STAFF, theirs, ROOM);
    // The first one started is the first one waiting, so it goes first once the holder lets go.
    const first = adminFirst ? clear() : move();
    await a.blocked(1);
    const second = adminFirst ? move() : clear();
    await a.blocked(2);
    await release();
    const [cleared, moved] = adminFirst ? [await first, await second] : [await second, await first];
    assert.deepEqual([cleared, moved], ["unlinked", "linked"], String(adminFirst));
    assert.equal(await a.linkOf(hall), null);
    assert.equal(await a.linkOf(theirs), ROOM);
    const [{ n }] = await a.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where action = 'venue.profile_unlinked' and actor = ${ADMIN}`;
    // The admin cleared ROOM off the page only when they went first; after the move there was nothing to clear.
    assert.equal(n, adminFirst ? 1 : 0, String(adminFirst));
    await a.admin.end();
  }
});

// ---------------------------------------------------------------------------
// A hall's one upcoming list: the Runout events at venue accounts, on real Postgres
// ---------------------------------------------------------------------------

const HALL_A = "0b000000-0000-4000-8000-00000000a1e1";
const HALL_B = "0b000000-0000-4000-8000-00000000b1e1";

before(() => {
  if (!BIN) return;
  (cluster as Cluster).createDatabase("hallev", "ven");
  const t = (id: string, state: Record<string, unknown>) => `insert into public.tournaments (id, state) values ('${id}', '${JSON.stringify({ id, ...state })}'::jsonb);`;
  (cluster as Cluster).psqlFile(
    "hallev",
    `insert into venue.venues (id, name, timezone) values ('${HALL_A}', 'Hall A', 'America/Toronto'), ('${HALL_B}', 'Hall B', 'America/Toronto');
     ${t("sunday01", { name: "Sunday 9-Ball", date: "2026-12-20", status: "setup" })}
     ${t("monteam1", { kind: "team", name: "Monday Doubles", date: "2026-12-21", startTime: "19:00" })}
     ${t("nodate01", { name: "No date", date: "", status: "setup" })}
     ${t("calledof", { name: "Called off", date: "2026-12-22", status: "setup", cancelled: { at: 1 } })}
     ${t("finished", { name: "Finished", date: "2026-12-20", status: "done" })}
     ${t("lastweek", { name: "Last week", date: "2026-12-01", status: "setup" })}
     ${t("bhall001", { name: "At B", date: "2026-12-20", status: "running" })}
     ${t("nohall01", { name: "At no hall", date: "2026-12-20", status: "setup" })}
     insert into public.event_venues (event_id, venue_id) values ('sunday01', '${HALL_A}'), ('monteam1', '${HALL_A}'), ('nodate01', '${HALL_A}'),
       ('calledof', '${HALL_A}'), ('finished', '${HALL_A}'), ('lastweek', '${HALL_A}'), ('bhall001', '${HALL_B}');`,
  );
});

test("runoutAt and eventHall on real Postgres: ids as one text parameter, days compared as text, finished left out, called off marked (so its old posts hide with it)", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const v = postgresStore({ host: dir, port, user: "runout_server", database: "hallev" }).venues!;
  const got = await v.runoutAt([HALL_A, HALL_B], "2026-12-17");
  assert.deepEqual(
    (got.get(HALL_A) ?? []).map((r) => [r.eventId, r.name, r.date, r.startTime, r.status, r.cancelled]),
    [
      ["nodate01", "No date", "", null, "setup", false],
      ["sunday01", "Sunday 9-Ball", "2026-12-20", null, "setup", false],
      ["monteam1", "Monday Doubles", "2026-12-21", "19:00", null, false],
      ["calledof", "Called off", "2026-12-22", null, "setup", true],
    ],
  );
  assert.deepEqual((got.get(HALL_B) ?? []).map((r) => r.eventId), ["bhall001"]);
  assert.deepEqual([...(await v.runoutAt([HALL_B], "2026-12-17")).keys()], [HALL_B]);
  assert.equal((await v.runoutAt([], "2026-12-17")).size, 0);
  assert.equal(await v.eventHall("sunday01"), HALL_A);
  assert.equal(await v.eventHall("nohall01"), null);
  assert.equal(await v.eventHall("nosuch01"), null);
  // The server login can read these two tables but not write where an event is (0243).
  const server = postgres({ host: dir, port, user: "runout_server", database: "hallev", max: 1 });
  try {
    await assert.rejects(server`insert into public.event_venues (event_id, venue_id) values ('nohall01', ${HALL_A})`, /permission denied/);
  } finally {
    await server.end();
  }
});
