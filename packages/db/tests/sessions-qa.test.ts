// Backend QA for 0006_venue_sessions.sql (PR #77): the contract of every
// function by role, simulated interleavings for the races PGlite can't run
// for real, re-run safety, and a load loop with query plans.
//
// PGlite is one connection, so two transactions never run at the same time
// here. Where a race matters, these tests check the lock is actually taken
// (the row's xmax is the current transaction's id) or set up the state the
// losing transaction would see, and leave the rest to Postgres's locking.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { freshDatabase, migrationOrder } from "../src/local.ts";

const FOLDER = new URL("../supabase/migrations/", import.meta.url);
const SESSIONS_SCRIPT = readFileSync(new URL("0006_venue_sessions.sql", FOLDER), "utf8");

const ANN = "00000000-0000-4000-8000-00000000000a"; // owner of Ann's Hall
const BOB = "00000000-0000-4000-8000-00000000000b"; // owner of Bob's Billiards
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff at Ann's
const DEE = "00000000-0000-4000-8000-00000000000d"; // manager at Ann's
const EVE = "00000000-0000-4000-8000-00000000000e"; // signed in, on no staff
const MISSING = "00000000-0000-4000-8000-000000000999";

async function as(db: PGlite, user: string | null) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
}

async function asOwner(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
const changed = async (db: PGlite, sql: string, params: unknown[] = []) => (await db.query(sql, params)).affectedRows ?? 0;

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => {
    assert.match(e.message, message);
    return true;
  });
}

const startSession = (db: PGlite, tableId: string | null, rateId: string | null, label: string | null = null) =>
  one<string>(db, "select venue.start_session($1, $2, $3) as r", [tableId, rateId, label]);
const startTab = (db: PGlite, venueId: string | null, label: string | null) =>
  one<string>(db, "select venue.start_tab($1, $2) as r", [venueId, label]);
const endSession = async (db: PGlite, id: string) =>
  (await db.query<{ ended_at: Date; started_at: Date; closed_by: string | null }>("select * from venue.end_session($1)", [id])).rows[0];

/** Two venues: Ann's (Cal staff, Dee manager) and Bob's, each with one table and one rate. */
async function twoVenues() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ${[ANN, BOB, CAL, DEE, EVE].map((u) => `('${u}')`).join(", ")}`);
  await as(db, ANN);
  const a = await one<string>(db, "select venue.create_venue('Ann''s Hall', 'America/Toronto') as r");
  const staff = await one<string>(db, "select venue.create_invite($1, 'staff') as r", [a]);
  const manager = await one<string>(db, "select venue.create_invite($1, 'manager') as r", [a]);
  const aTable = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 1) returning id as r", [a]);
  const aRate = await one<string>(db, "insert into venue.rates (venue_id, label, hourly_cents, peak_hourly_cents) values ($1, 'Standard', 1500, 2000) returning id as r", [a]);
  await as(db, CAL);
  await db.query("select venue.accept_invite($1)", [staff]);
  await as(db, DEE);
  await db.query("select venue.accept_invite($1)", [manager]);
  await as(db, BOB);
  const b = await one<string>(db, "select venue.create_venue('Bob''s Billiards', 'America/Vancouver') as r");
  const bTable = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 1) returning id as r", [b]);
  const bRate = await one<string>(db, "insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1200) returning id as r", [b]);
  return { db, a, aTable, aRate, b, bTable, bRate };
}

// ---------------------------------------------------------------------------
// Contract by role
// ---------------------------------------------------------------------------

test("contract: anon can call nothing and read nothing", async () => {
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await as(db, null);
  await refuses(() => startSession(db, aTable, aRate), /permission denied/);
  await refuses(() => startTab(db, a, "Bar"), /permission denied/);
  await refuses(() => endSession(db, id), /permission denied/);
  await refuses(() => db.query("select * from venue.sessions"), /permission denied/);
  await refuses(() => db.query("insert into venue.sessions (venue_id, label) values ($1, 'x')", [a]), /permission denied/);
  await refuses(() => db.query("update venue.sessions set ended_at = now()"), /permission denied/);
  await db.close();
});

test("contract: every staff role at the venue can start, rename and end; outsiders get the same plain errors", async () => {
  const { db, a, aTable, aRate, b } = await twoVenues();
  for (const user of [ANN, DEE, CAL]) {
    await as(db, user);
    const id = await startSession(db, aTable, aRate, `By ${user.slice(-1)}`);
    assert.equal(await changed(db, "update venue.sessions set label = 'Renamed' where id = $1", [id]), 1, user);
    const ended = await endSession(db, id);
    assert.equal(ended.closed_by, user);
    const tab = await startTab(db, a, "Tab");
    assert.equal((await endSession(db, tab)).closed_by, user);
  }
  await as(db, CAL);
  const open = await startSession(db, aTable, aRate, "Sam");
  const tab = await startTab(db, a, "Bar");

  // Bob owns another venue; Eve is on no staff. Neither can see that Ann's rows exist.
  for (const user of [BOB, EVE]) {
    await as(db, user);
    await refuses(() => startSession(db, aTable, aRate), /^That table was not found\.$/);
    await refuses(() => startTab(db, a, "Sneaky"), /^You are not on this venue's staff\.$/);
    await refuses(() => endSession(db, open), /^That session was not found\.$/);
    await refuses(() => endSession(db, tab), /^That session was not found\.$/);
    assert.equal(await changed(db, "update venue.sessions set label = 'x'"), 0);
    assert.equal((await db.query("select 1 from venue.sessions")).rows.length, 0);
    // A table id that doesn't exist reads the same as one in another venue.
    await refuses(() => startSession(db, MISSING, aRate), /^That table was not found\.$/);
    await refuses(() => startTab(db, MISSING, "x"), /^You are not on this venue's staff\.$/);
  }
  // Ann's staff can't open a tab at Bob's.
  await as(db, CAL);
  await refuses(() => startTab(db, b, "x"), /^You are not on this venue's staff\.$/);
  await db.close();
});

test("contract: null and odd arguments get plain messages", async () => {
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  await refuses(() => startSession(db, aTable, null), /^Pick a rate for table 1\.$/);
  await refuses(() => endSession(db, null as unknown as string), /^That session was not found\.$/);
  // Found in QA (#104), fixed: a missing table or venue is named, rather than
  // blaming the caller's staff role.
  await refuses(() => startSession(db, null, aRate), /^Pick a table\.$/);
  await refuses(() => startSession(db, null, null, "Sam"), /^Pick a table\.$/);
  await refuses(() => startTab(db, null, "Bar"), /^Pick a venue\.$/);
  // A 60-character name is the limit in characters, not bytes.
  const emoji = "\u{1F3B1}".repeat(60);
  const tab = await startTab(db, a, emoji);
  assert.equal(await one(db, "select length(label) as r from venue.sessions where id = $1", [tab]), 60);
  await refuses(() => startTab(db, a, emoji + "x"), /at most 60 characters/);
  await db.close();
});

// ---------------------------------------------------------------------------
// Locks and simulated interleavings
// ---------------------------------------------------------------------------

/**
 * Whether this transaction (or one of its subtransactions: start_session's
 * exception block runs as one) has locked or written the row: its xmax is a
 * transaction id from this transaction on.
 */
const lockedByMe = (db: PGlite, table: string, id: string) =>
  one<boolean>(db, `select xmax::text::bigint >= txid_current() % 4294967296 as r from ${table} where id = $1`, [id]);

test("locks: starting locks the table's row inside the caller's transaction", async () => {
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  await db.exec("begin");
  assert.equal(await lockedByMe(db, "venue.tables", aTable), false);
  await startSession(db, aTable, aRate);
  assert.equal(await lockedByMe(db, "venue.tables", aTable), true, "a second start on this table would wait here");
  await db.exec("commit");

  // end_session's own lock (`for update` before its check) can't be seen
  // from here once its update has replaced the row; the double-end tests in
  // venue.test.ts cover what it guards.
  await db.close();
});

test("locks: opening a tab or starting a table holds the venue's row against a currency change", async () => {
  // Found in QA (#101), fixed: the venue is read with a key-share lock, so a
  // currency change in flight makes the start wait and then read the new
  // currency, and a start in flight makes the change wait and then see it.
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  for (const start of [() => startTab(db, a, "Bar"), () => startSession(db, aTable, aRate)]) {
    await db.exec("begin");
    assert.equal(await lockedByMe(db, "venue.venues", a), false);
    await start();
    assert.equal(await lockedByMe(db, "venue.venues", a), true);
    await db.exec("rollback");
  }
  await db.close();
});

test("interleaving: the loser of two starts, waking after the winner commits, gets the plain error", async () => {
  // What the second transaction sees after its `for update` wait: the
  // winner's open session, committed.
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  await startSession(db, aTable, aRate, "Winner");
  await as(db, DEE);
  await db.exec("begin");
  await refuses(() => startSession(db, aTable, aRate, "Loser"), /^Table 1 already has a session running\./);
  await db.exec("rollback");
  // Under repeatable read the loser's snapshot misses the winner, so the
  // unique index stops it, and start_session turns that into a plain error.
  await asOwner(db);
  await db.exec("alter table venue.sessions disable trigger open_session");
  await refuses(
    () =>
      db.query(`insert into venue.sessions (venue_id, table_id, tab_id, rate_id, hourly_cents, currency, timezone, peak_days)
                select venue_id, table_id, tab_id, rate_id, 1, currency, timezone, peak_days from venue.sessions where table_id is not null`),
    /sessions_one_open_per_table/,
  );
  await db.exec("alter table venue.sessions enable trigger open_session");
  await db.close();
});

test("interleaving: start, end and start again on one table inside one transaction", async () => {
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  await db.exec("begin");
  const first = await startSession(db, aTable, aRate);
  const ended = await endSession(db, first);
  assert.deepEqual(ended.ended_at, ended.started_at, "now() hasn't moved, so a zero-length session is allowed");
  const second = await startSession(db, aTable, aRate);
  await db.exec("savepoint again");
  await refuses(() => startSession(db, aTable, aRate), /already has a session running/);
  await db.exec("rollback to savepoint again");
  await db.exec("commit");
  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where ended_at is null and table_id is not null"), 1);
  assert.equal(await one(db, "select id as r from venue.sessions where ended_at is null and table_id is not null"), second);
  await db.close();
});

test("interleaving: ending in a transaction that began before the session started", async () => {
  // Real order: T1 begins (now() = t0); T2 starts a session at t0 + 1s and
  // commits; T1 ends it. T1 stamps ended_at = t0, before started_at. Here the
  // session is backdated into the future to stand in for T2.
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await asOwner(db);
  await db.exec("alter table venue.sessions disable trigger change_session");
  await db.query("update venue.sessions set started_at = now() + interval '1 second' where id = $1", [id]);
  await db.exec("alter table venue.sessions enable trigger change_session");
  await as(db, CAL);
  // Found in QA (#104), fixed: it ends at its own start rather than failing
  // with a raw check-constraint error.
  const ended = await endSession(db, id);
  assert.deepEqual(ended.ended_at, ended.started_at);
  await db.close();
});

test("interleaving: ending while the venue's currency change is refused", async () => {
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await as(db, DEE);
  await db.query("delete from venue.rates where id = $1", [aRate]);
  await db.exec("begin");
  await refuses(() => db.query("update venue.venues set currency = 'USD' where id = $1", [a]), /sessions or tabs open in CAD/);
  await db.exec("rollback");
  // Ending the table time leaves its tab open; closing the tab closes both.
  await as(db, CAL);
  assert.ok((await endSession(db, id)).ended_at);
  await as(db, DEE);
  await refuses(() => db.query("update venue.venues set currency = 'USD' where id = $1", [a]), /sessions or tabs open in CAD/);
  await as(db, CAL);
  await endSession(db, await one<string>(db, "select tab_id as r from venue.sessions where id = $1", [id]));
  await as(db, DEE);
  assert.equal(await changed(db, "update venue.venues set currency = 'USD' where id = $1", [a]), 1);
  await db.close();
});

// ---------------------------------------------------------------------------
// Data integrity
// ---------------------------------------------------------------------------

test("integrity: a table with sessions can't be moved to another venue", async () => {
  // Found in QA (#103), fixed: an owner of two venues could move a table with
  // an open session to the other venue, leaving the session billed to the
  // first venue while the table belonged to the second. Now refused.
  const { db, a, aTable, aRate, b } = await twoVenues();
  await as(db, BOB);
  const invite = await one<string>(db, "select venue.create_invite($1, 'owner') as r", [b]);
  await as(db, ANN);
  await db.query("select venue.accept_invite($1)", [invite]);
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await as(db, ANN);
  await refuses(() => db.query("update venue.tables set venue_id = $1, number = 7 where id = $2", [b, aTable]), /^Table 1 has sessions on record at this venue, so it can't move to another one\./);
  await asOwner(db);
  const { rows } = await db.query<{ session_venue: string; table_venue: string }>(
    "select s.venue_id as session_venue, t.venue_id as table_venue from venue.sessions s join venue.tables t on t.id = s.table_id where s.id = $1",
    [id],
  );
  assert.deepEqual(rows, [{ session_venue: a, table_venue: a }]);
  await db.close();
});

test("integrity: names are trimmed of spaces, tabs and newlines", async () => {
  // Found in QA (#104), fixed: a name of only tabs or newlines used to pass.
  const { db, a } = await twoVenues();
  await as(db, CAL);
  await refuses(() => startTab(db, a, "\t\n"), /^Give the tab a name\.$/);
  await refuses(() => startTab(db, a, " \r\n\t "), /^Give the tab a name\.$/);
  const tab = await startTab(db, a, "\tSam's tab\n");
  assert.equal(await one(db, "select label as r from venue.sessions where id = $1", [tab]), "Sam's tab");
  await refuses(() => db.query("update venue.sessions set label = E'\\n' where id = $1", [tab]), /^A tab needs a name\.$/);
  await db.close();
});

test("integrity: the price is whole cents copied once; peak price and currency come with it", async () => {
  const { db, aTable, aRate, b, bTable, bRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await as(db, DEE);
  await db.query("update venue.rates set hourly_cents = 1, peak_hourly_cents = null where id = $1", [aRate]);
  await asOwner(db);
  const row = (await db.query<{ hourly_cents: number; peak_hourly_cents: number; currency: string }>(
    "select hourly_cents, peak_hourly_cents, currency from venue.sessions where id = $1",
    [id],
  )).rows[0];
  assert.deepEqual(row, { hourly_cents: 1500, peak_hourly_cents: 2000, currency: "CAD" });
  const types = await db.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_schema = 'venue' and table_name = 'sessions' and column_name like '%cents' order by 1",
  );
  assert.deepEqual(types.rows.map((r) => r.data_type), ["integer", "integer"]);
  // Bob's venue is USD: its sessions and tabs take USD.
  await as(db, BOB);
  await db.query("delete from venue.rates where id = $1", [bRate]);
  await db.query("update venue.venues set currency = 'USD' where id = $1", [b]);
  const usdRate = await one<string>(db, "insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'US', 1000) returning id as r", [b]);
  const s = await startSession(db, bTable, usdRate);
  const t = await startTab(db, b, "Bar");
  assert.deepEqual(
    (await db.query("select currency from venue.sessions where id in ($1, $2)", [s, t])).rows,
    [{ currency: "USD" }, { currency: "USD" }],
  );
  await db.close();
});

test("integrity: started_at and ended_at are instants; the business day is read in the venue's zone", async () => {
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await asOwner(db);
  // Stand in for a session that started at 02:59 and one at 03:00 Toronto time
  // (EST, UTC-5), on Saturday 2026-12-12.
  await db.exec("alter table venue.sessions disable trigger change_session");
  await db.query("update venue.sessions set started_at = '2026-12-12 07:59:00+00' where id = $1", [id]);
  await db.exec("alter table venue.sessions enable trigger change_session");
  const day = await one<string>(
    db,
    `select ((s.started_at at time zone v.timezone) - make_interval(hours => v.day_cutoff_hour))::date::text as r
       from venue.sessions s join venue.venues v on v.id = s.venue_id where s.id = $1`,
    [id],
  );
  assert.equal(day, "2026-12-11", "02:59 belongs to the day before");
  await db.query("set timezone = 'Asia/Tokyo'");
  const day2 = await one<string>(
    db,
    `select ((s.started_at + interval '1 minute') at time zone v.timezone - make_interval(hours => v.day_cutoff_hour))::date::text as r
       from venue.sessions s join venue.venues v on v.id = s.venue_id where s.id = $1`,
    [id],
  );
  assert.equal(day2, "2026-12-12", "03:00 starts the new day, whatever the server's own zone");
  await db.query("reset timezone");
  await db.close();
});

test("integrity: deleting a staff member's account keeps their sessions, open and ended", async () => {
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const ended = await startSession(db, aTable, aRate, "Sam");
  await endSession(db, ended);
  const open = await startTab(db, a, "Bar");
  await asOwner(db);
  await db.query("delete from auth.users where id = $1", [CAL]);
  const { rows } = await db.query<{ opened_by: string | null; closed_by: string | null }>("select opened_by, closed_by, ended_at is null as open from venue.sessions order by started_at, open");
  assert.deepEqual(rows.map((r) => [r.opened_by, r.closed_by]), [[null, null], [null, null], [null, null]], "Sam's table time, its tab, and the bar tab");
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where id in ($1, $2)", [ended, open]), 2);
  await db.close();
});

test("integrity: deleting a tournament whose match put players on a table", async () => {
  // Found in QA (#102), fixed: event_id is "on delete set null" and a check
  // needs event_id whenever match_id is set, so the tournament couldn't be
  // deleted once P3-12 linked a match. Clearing the event now clears the match.
  const { db, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const id = await startSession(db, aTable, aRate);
  await asOwner(db);
  await db.query("insert into public.tournaments (id, state) values ('ev1', '{}')");
  // Only P3-12's link sets these; stand in for it with the trigger out of the way.
  await db.exec("alter table venue.sessions disable trigger change_session");
  await db.query("update venue.sessions set source = 'match', event_id = 'ev1', match_id = 'm1' where id = $1", [id]);
  await db.exec("alter table venue.sessions enable trigger change_session");
  assert.equal(await changed(db, "delete from public.tournaments where id = 'ev1'"), 1);
  const { rows } = await db.query("select source, event_id, match_id, ended_at from venue.sessions where id = $1", [id]);
  assert.deepEqual(rows, [{ source: "match", event_id: null, match_id: null, ended_at: null }], "the session stays, open, with its link cleared");
  await db.close();
});

// ---------------------------------------------------------------------------
// Re-run safety
// ---------------------------------------------------------------------------

test("re-run: 0006 twice more keeps data, grants, policies and triggers exactly as they were", async () => {
  const { db, a, aTable, aRate } = await twoVenues();
  await as(db, CAL);
  const open = await startSession(db, aTable, aRate, "Sam");
  const tab = await startTab(db, a, "Bar");
  await endSession(db, tab);
  await asOwner(db);
  const snapshot = async () => ({
    rows: (await db.query("select * from venue.sessions order by id")).rows,
    triggers: (await db.query("select tgname, tgrelid::regclass::text as rel from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'venue.%' order by 1, 2")).rows,
    policies: (await db.query("select policyname, cmd from pg_policies where schemaname = 'venue' and tablename = 'sessions' order by 1")).rows,
    grants: (await db.query("select grantee, privilege_type, column_name from information_schema.column_privileges where table_schema = 'venue' and table_name = 'sessions' and grantee in ('anon', 'authenticated', 'PUBLIC') order by 1, 2, 3")).rows,
    indexes: (await db.query("select indexname from pg_indexes where schemaname = 'venue' and tablename = 'sessions' order by 1")).rows,
  });
  const before = await snapshot();
  await db.exec(SESSIONS_SCRIPT);
  await db.exec(SESSIONS_SCRIPT);
  assert.deepEqual(await snapshot(), before);
  await as(db, CAL);
  await refuses(() => startSession(db, aTable, aRate), /already has a session running/);
  await endSession(db, open);
  await db.close();
});

test("re-run: 0001 to 0006 in order, one file at a time, on a fresh database, then each again", async () => {
  const files = migrationOrder(readdirSync(FOLDER));
  // Later migrations (0012 onwards) run after these two, as they do on Supabase.
  assert.deepEqual(files.slice(4, 6), ["0005_venue.sql", "0006_venue_sessions.sql"]);
  // The same Supabase stand-in freshDatabase sets up, without its joined run.
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to anon, authenticated;
  `);
  for (const pass of [1, 2]) {
    for (const file of files) {
      await db.exec(readFileSync(new URL(file, FOLDER), "utf8")).catch((e: Error) => {
        throw new Error(`pass ${pass}, ${file}: ${e.message}`);
      });
    }
  }
  const triggers = await one<number>(db, "select count(*)::int as r from pg_trigger where not tgisinternal and tgrelid = 'venue.sessions'::regclass");
  // 0006's four, and 0224's refuse_archived (an archived venue gets no new or changed session).
  assert.equal(triggers, 5);
  await db.close();
});

// ---------------------------------------------------------------------------
// Load and query plans
// ---------------------------------------------------------------------------

test("load: 3000 start/end cycles stay correct and don't slow down", async () => {
  const { db, a, aRate } = await twoVenues();
  await as(db, ANN);
  const tables: string[] = [];
  for (let n = 2; n <= 21; n++) {
    tables.push(await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, $2) returning id as r", [a, n]));
  }
  await as(db, CAL);
  const CYCLES = 3000;
  const BATCH = 500;
  const timings: number[] = [];
  let t = performance.now();
  for (let i = 0; i < CYCLES; i++) {
    const table = tables[i % tables.length];
    const id = await startSession(db, table, aRate, `Player ${i}`);
    // Every so often, a second start on a busy table must still be refused.
    if (i % 97 === 0) await refuses(() => startSession(db, table, aRate), /already has a session running/);
    const tab = await one<string>(db, "select tab_id as r from venue.sessions where id = $1", [id]);
    // Half the time the clock stops first; half the time closing the tab stops it.
    if (i % 2 === 0) await endSession(db, id);
    await endSession(db, tab);
    if (i % 50 === 0) await endSession(db, await startTab(db, a, `Tab ${i}`));
    if ((i + 1) % BATCH === 0) {
      timings.push(performance.now() - t);
      // PGlite never runs autovacuum, so without this the plans cached for the
      // triggers stay the ones made on an empty table and every batch gets
      // slower (#135). On Supabase, autoanalyze does this. Not timed.
      await asOwner(db);
      await db.query("analyze venue.sessions");
      await as(db, CAL);
      t = performance.now();
    }
  }
  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where table_id is not null"), CYCLES);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where ended_at is null"), 0);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where ended_at < started_at or closed_by is distinct from $1", [CAL]), 0);
  // Against the median batch, not the first, so one slow batch (warm-up, or a
  // busy CI machine) doesn't decide it.
  const median = [...timings].sort((x, y) => x - y)[Math.floor(timings.length / 2)];
  const last = timings[timings.length - 1];
  console.log(`load: ms per ${BATCH} cycles: ${timings.map((x) => x.toFixed(0)).join(", ")}`);
  assert.ok(last < median * 2.5, `the last batch (${last.toFixed(0)} ms) is not much slower than the median (${median.toFixed(0)} ms)`);

  // Query plans need realistic history: a year of sessions across 30 venues,
  // written as the database owner with the start trigger out of the way.
  await db.exec("alter table venue.sessions disable trigger open_session");
  await db.exec(`
    insert into venue.venues (id, name, timezone)
      select gen_random_uuid(), 'Venue ' || g, 'America/Toronto' from generate_series(1, 30) g;
    insert into venue.sessions (venue_id, label, currency, started_at, ended_at)
      select v.id, 'History', 'CAD', t, t + interval '1 hour'
        from venue.venues v, generate_series(now() - interval '365 days', now() - interval '2 hours', interval '3 hours') t;
  `);
  await db.exec("alter table venue.sessions enable trigger open_session");
  // A floor in use: some tables playing. With nothing open anywhere, the two
  // partial indexes on open rows tie and the planner can pick either one.
  await as(db, CAL);
  for (const table of tables.slice(1, 11)) await startSession(db, table, aRate);
  await asOwner(db);
  await db.query("analyze venue.sessions");
  const total = await one<number>(db, "select count(*)::int as r from venue.sessions");
  console.log(`plans run over ${total} sessions`);
  const plan = async (sql: string, params: unknown[] = []) =>
    (await db.query<{ "QUERY PLAN": string }>(`explain analyze ${sql}`, params)).rows.map((r) => r["QUERY PLAN"]).join("\n");
  const openOnTable = await plan("select 1 from venue.sessions s where s.table_id = $1 and s.ended_at is null", [tables[0]]);
  console.log(`plan (open_session's check):\n${openOnTable}`);
  assert.match(openOnTable, /sessions_one_open_per_table/);
  const openAtVenue = await plan("select 1 from venue.sessions s where s.venue_id = $1 and s.ended_at is null", [a]);
  console.log(`plan (keep_open_currency, floor screen's open sessions):\n${openAtVenue}`);
  // Found in QA (#105), fixed: a partial index for what's open at a venue.
  assert.match(openAtVenue, /sessions_open_by_venue/);
  const today = await plan(
    "select * from venue.sessions where venue_id = $1 and started_at >= now() - interval '1 day' and started_at < now()",
    [a],
  );
  console.log(`plan (one business day):\n${today}`);
  assert.match(today, /sessions_venue_started/);
  // The floor screen as staff, through RLS.
  await as(db, CAL);
  const asStaff = await plan("select * from venue.sessions where ended_at is null");
  console.log(`plan (staff reading open sessions through RLS):\n${asStaff}`);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) await db.query("select * from venue.sessions where ended_at is null");
  console.log(`staff floor query: ${((performance.now() - t0) / 20).toFixed(1)} ms each over ${total} rows`);
  await db.close();
});
