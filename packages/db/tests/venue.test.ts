// Runs every migration, 0005_venue.sql and 0006_venue_sessions.sql included, on
// PGlite and checks who can see and change a venue, its staff, invites, tables,
// rates, and its table sessions and tabs.
//
// The venue schema is made first here with the same default grants Supabase
// gives public (every new table and function to anon and authenticated), so
// a grant the script forgets to take back shows up as a failing test.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase } from "../src/local.ts";

const VENUE_SCRIPT = readFileSync(new URL("../supabase/migrations/0005_venue.sql", import.meta.url), "utf8");
const SESSIONS_SCRIPT = readFileSync(new URL("../supabase/migrations/0006_venue_sessions.sql", import.meta.url), "utf8");

const HOSTILE_DEFAULTS = `
  create schema venue;
  alter default privileges in schema venue grant all on tables to anon, authenticated;
  alter default privileges in schema venue grant all on functions to anon, authenticated;
  alter default privileges in schema venue grant all on sequences to anon, authenticated;
`;

const ANN = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const CAL = "00000000-0000-4000-8000-00000000000c";
const DEE = "00000000-0000-4000-8000-00000000000d";
const EVE = "00000000-0000-4000-8000-00000000000e";

async function venueDatabase() {
  const db = await freshDatabase(HOSTILE_DEFAULTS);
  await db.query(`insert into auth.users (id) values ${[ANN, BOB, CAL, DEE, EVE].map((u) => `('${u}')`).join(", ")}`);
  return db;
}

/** Acts as this signed-in user through the app's role, or as the public role when null. */
async function as(db: PGlite, user: string | null) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
}

/** Acts as the database's owner, for setting up and for reading what really happened. */
async function asOwner(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
const createVenue = (db: PGlite, name: string, timezone = "America/Toronto") =>
  one<string>(db, "select venue.create_venue($1, $2) as r", [name, timezone]);
const createInvite = (db: PGlite, venueId: string, role: string) =>
  one<string>(db, "select venue.create_invite($1, $2) as r", [venueId, role]);
const acceptInvite = (db: PGlite, token: string) => one<string>(db, "select venue.accept_invite($1) as r", [token]);
const changed = async (db: PGlite, sql: string, params: unknown[] = []) => (await db.query(sql, params)).affectedRows ?? 0;

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

/** Ann owns a venue with Cal as staff and Dee as manager, one table and one rate. */
async function hall(db: PGlite) {
  await as(db, ANN);
  const id = await createVenue(db, "Ann's Hall");
  const staffToken = await createInvite(db, id, "staff");
  const managerToken = await createInvite(db, id, "manager");
  await db.query("insert into venue.tables (venue_id, number, size) values ($1, 1, '9ft')", [id]);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents, currency) values ($1, 'Standard', 1500, 'CAD')", [id]);
  await as(db, CAL);
  await acceptInvite(db, staffToken);
  await as(db, DEE);
  await acceptInvite(db, managerToken);
  return id;
}

test("a new venue has its maker as owner and Runout's defaults", async () => {
  const db = await venueDatabase();
  await as(db, ANN);
  const id = await createVenue(db, "  Ann's Hall  ");
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), "owner");
  const { rows } = await db.query("select name, currency, tax_rate_bp, day_cutoff_hour, peak_days from venue.venues");
  assert.deepEqual(rows, [{ name: "Ann's Hall", currency: "CAD", tax_rate_bp: 0, day_cutoff_hour: 3, peak_days: [] }]);
  await as(db, null);
  await refuses(() => createVenue(db, "No one's"), /permission denied/);
  await as(db, ANN);
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await refuses(() => createVenue(db, "No one's"), /Sign in/);
  await db.close();
});

test("staff of one venue cannot read or change another venue", async () => {
  const db = await venueDatabase();
  const a = await hall(db);
  await as(db, BOB);
  const b = await createVenue(db, "Bob's Billiards");
  await db.query("insert into venue.tables (venue_id, number) values ($1, 1)", [b]);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1200)", [b]);
  await createInvite(db, b, "staff");

  for (const user of [ANN, CAL, DEE]) {
    await as(db, user);
    assert.deepEqual((await db.query("select id from venue.venues")).rows, [{ id: a }], user);
    for (const table of ["staff", "tables", "rates", "invites"]) {
      assert.equal((await db.query(`select 1 from venue.${table} where venue_id = $1`, [b])).rows.length, 0, `${user} reads ${table}`);
    }
    assert.equal(await one(db, "select venue.my_role($1) as r", [b]), null);
    assert.equal(await changed(db, "update venue.venues set tax_rate_bp = 1300 where id = $1", [b]), 0);
    assert.equal(await changed(db, "update venue.tables set status = 'inactive' where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "update venue.rates set hourly_cents = 1 where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "delete from venue.tables where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "update venue.staff set role = 'staff' where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "delete from venue.staff where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "delete from venue.invites where venue_id = $1", [b]), 0);
    assert.equal(await changed(db, "delete from venue.venues where id = $1", [b]), 0);
    await refuses(() => db.query("insert into venue.tables (venue_id, number) values ($1, 9)", [b]), /row-level security/);
    await refuses(() => db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Free', 0)", [b]), /row-level security/);
    await refuses(() => createInvite(db, b, "owner"), /Only an owner/);
  }
  // A manager moving one of their own tables into the other venue is refused too.
  await as(db, DEE);
  await refuses(() => db.query("update venue.tables set venue_id = $1 where venue_id = $2", [b, a]), /row-level security/);

  await asOwner(db);
  const { rows } = await db.query<{ n: number }>(
    "select (select count(*) from venue.tables where venue_id = $1)::int + (select count(*) from venue.rates where venue_id = $1 and hourly_cents = 1200)::int as n",
    [b],
  );
  assert.equal(rows[0].n, 2, "Bob's venue is as he left it");
  assert.equal(await one(db, "select count(*)::int as r from venue.invites where venue_id = $1 and accepted_at is null", [b]), 1);
  await db.close();
});

test("the public role reads nothing and can run nothing in the venue schema", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await as(db, null);
  for (const table of ["venues", "staff", "invites", "tables", "rates", "sessions"]) {
    await refuses(() => db.query(`select * from venue.${table}`), /permission denied/);
  }
  await refuses(() => db.query("select venue.my_role($1)", [id]), /permission denied/);
  await refuses(() => db.query("select venue.start_tab($1, 'Walk-up')", [id]), /permission denied/);
  await refuses(() => acceptInvite(db, "x".repeat(64)), /permission denied/);

  await asOwner(db);
  const { rows: tables } = await db.query(`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'venue' and c.relkind = 'r'
       and (has_table_privilege('anon', c.oid, 'select, insert, update, delete')
            or has_any_column_privilege('anon', c.oid, 'select, insert, update'))`);
  assert.deepEqual(tables, []);
  const { rows: functions } = await db.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'venue' and has_function_privilege('anon', p.oid, 'execute')`);
  assert.deepEqual(functions, []);
  // Signed-in users can run the app's functions and no others.
  const { rows: callable } = await db.query<{ proname: string }>(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'venue' and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
  assert.deepEqual(
    callable.map((r) => r.proname),
    ["accept_invite", "create_invite", "create_venue", "end_session", "has_role", "move_session", "my_role", "start_session", "start_tab", "tidy_label"],
  );
  await db.close();
});

test("every venue table has row level security on, and no policy on staff reads staff itself", async () => {
  const db = await venueDatabase();
  const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(`
    select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'venue' and c.relkind = 'r' order by 1`);
  assert.deepEqual(
    rows.map((r) => [r.relname, r.relrowsecurity]),
    // 0222 (POS3) adds menu_items, order_lines and order_line_changes; 0223 (POS4) empty_tab_closes, ledger_entries and payments; server path only.
    ["empty_tab_closes", "invites", "ledger_entries", "menu_items", "order_line_changes", "order_lines", "payments", "rates", "sessions", "staff", "tables", "venues"].map((t) => [t, true]),
  );
  const { rows: policies } = await db.query<{ qual: string | null; with_check: string | null }>(
    "select qual, with_check from pg_policies where schemaname = 'venue' and tablename = 'staff'",
  );
  for (const p of policies) {
    // Only the role helpers, never a query of their own.
    assert.doesNotMatch(`${p.qual} ${p.with_check}`, /select|venue\.staff/i, "a staff policy reads staff through RLS");
  }
  await db.close();
});

test("staff cannot change the venue, its tables or rates; a manager can", async () => {
  const db = await venueDatabase();
  const id = await hall(db);

  await as(db, CAL);
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), "staff");
  assert.equal((await db.query("select 1 from venue.tables")).rows.length, 1, "staff can see the tables");
  assert.equal((await db.query("select 1 from venue.rates")).rows.length, 1, "and the rates");
  assert.equal(await changed(db, "update venue.tables set status = 'maintenance'"), 0);
  assert.equal(await changed(db, "delete from venue.tables"), 0);
  assert.equal(await changed(db, "update venue.rates set hourly_cents = 0"), 0);
  assert.equal(await changed(db, "delete from venue.rates"), 0);
  assert.equal(await changed(db, "update venue.venues set tax_rate_bp = 0"), 0);
  await refuses(() => db.query("insert into venue.tables (venue_id, number) values ($1, 2)", [id]), /row-level security/);
  await refuses(() => db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Cheap', 1)", [id]), /row-level security/);

  await as(db, DEE);
  await db.query("insert into venue.tables (venue_id, number, name, size) values ($1, 2, 'Bar box', 'bar_box')", [id]);
  assert.equal(await changed(db, "update venue.tables set status = 'maintenance' where number = 1"), 1);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents, peak_hourly_cents) values ($1, 'Peak', 1500, 2000)", [id]);
  assert.equal(await changed(db, "update venue.rates set active = false where label = 'Standard'"), 1);
  assert.equal(
    await changed(db, "update venue.venues set tax_rate_bp = 1300, peak_days = '{5,6}', peak_start_hour = 18, peak_end_hour = 2"),
    1,
  );
  assert.equal(await changed(db, "delete from venue.tables where number = 2"), 1);
  // A manager does not run the staff.
  assert.equal(await changed(db, "update venue.staff set role = 'owner' where user_id = $1", [DEE]), 0);
  assert.equal(await changed(db, "delete from venue.staff where user_id = $1", [CAL]), 0);
  assert.equal((await db.query("select 1 from venue.invites")).rows.length, 0, "a manager cannot see invites");
  await refuses(() => createInvite(db, id, "staff"), /Only an owner/);
  assert.equal(await changed(db, "delete from venue.venues"), 0, "only an owner deletes the venue");

  await asOwner(db);
  assert.deepEqual((await db.query("select number, status from venue.tables")).rows, [{ number: 1, status: "maintenance" }]);
  assert.equal(await one(db, "select tax_rate_bp as r from venue.venues"), 1300);
  await db.close();
});

test("only an owner changes roles, removes staff or makes invites", async () => {
  const db = await venueDatabase();
  const id = await hall(db);

  await as(db, CAL);
  assert.equal(await changed(db, "update venue.staff set role = 'manager' where user_id = $1", [CAL]), 0);
  await refuses(() => createInvite(db, id, "staff"), /Only an owner/);

  await as(db, ANN);
  assert.equal(await changed(db, "update venue.staff set role = 'manager' where user_id = $1", [CAL]), 1);
  assert.equal(await changed(db, "delete from venue.staff where user_id = $1", [DEE]), 1);
  // Only the role can change, not who or where.
  await refuses(() => db.query("update venue.staff set user_id = $1 where user_id = $2", [EVE, CAL]), /permission denied/);
  await refuses(() => db.query("insert into venue.staff (venue_id, user_id, role) values ($1, $2, 'owner')", [id, EVE]), /permission denied/);
  await refuses(() => db.query("insert into venue.invites (venue_id, role, token_hash) values ($1, 'owner', 'x')", [id]), /permission denied/);
  await refuses(() => createInvite(db, id, "admin"), /owner, a manager or staff/);
  assert.equal(await changed(db, "delete from venue.invites"), 2, "an owner can cancel invites");

  await asOwner(db);
  assert.deepEqual((await db.query("select user_id, role from venue.staff order by user_id")).rows, [
    { user_id: ANN, role: "owner" },
    { user_id: CAL, role: "manager" },
  ]);
  await db.close();
});

test("an invite works once, and not after it expires", async () => {
  const db = await venueDatabase();
  await as(db, ANN);
  const id = await createVenue(db, "Ann's Hall");
  const token = await createInvite(db, id, "manager");
  assert.match(token, /^[0-9a-f]{64}$/);

  await asOwner(db);
  const { rows } = await db.query<{ token_hash: string; expires_in: number }>(
    "select token_hash, round(extract(epoch from expires_at - created_at) / 86400)::int as expires_in from venue.invites",
  );
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, token, "the token itself is not stored");
  assert.equal(rows[0].expires_in, 7);

  await as(db, null);
  await refuses(() => acceptInvite(db, token), /permission denied/);
  await as(db, EVE);
  await refuses(() => acceptInvite(db, "0".repeat(64)), /not valid/);
  assert.equal(await acceptInvite(db, token), id);
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), "manager");
  await as(db, CAL);
  await refuses(() => acceptInvite(db, token), /already been used/);
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), null);

  await as(db, ANN);
  const late = await createInvite(db, id, "staff");
  await refuses(() => acceptInvite(db, late), /already on this venue's staff/);
  await asOwner(db);
  await db.query("update venue.invites set expires_at = now() - interval '1 second' where accepted_at is null");
  await as(db, CAL);
  await refuses(() => acceptInvite(db, late), /expired/);
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), null);

  await asOwner(db);
  assert.deepEqual((await db.query("select accepted_by from venue.invites order by created_at")).rows, [
    { accepted_by: EVE },
    { accepted_by: null },
  ]);
  await db.close();
});

test("a venue always keeps at least one owner", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await as(db, ANN);
  await refuses(() => db.query("update venue.staff set role = 'manager' where user_id = $1", [ANN]), /at least one owner/);
  await refuses(() => db.query("delete from venue.staff where user_id = $1", [ANN]), /at least one owner/);

  // With a second owner, either one can step down, but not both.
  await db.query("update venue.staff set role = 'owner' where user_id = $1", [DEE]);
  assert.equal(await changed(db, "update venue.staff set role = 'staff' where user_id = $1", [ANN]), 1);
  await as(db, DEE);
  await refuses(() => db.query("delete from venue.staff where role = 'owner'"), /at least one owner/);
  await refuses(() => db.query("update venue.staff set role = 'manager'"), /at least one owner/);

  // Deleting the sole owner's account is refused until someone else owns the venue.
  await asOwner(db);
  await refuses(() => db.query("delete from auth.users where id = $1", [DEE]), /at least one owner/);
  assert.equal(await one(db, "select count(*)::int as r from venue.staff where role = 'owner'"), 1);

  // Deleting the venue takes its staff, owner included, and everything else with it.
  await as(db, DEE);
  assert.equal(await changed(db, "delete from venue.venues where id = $1", [id]), 1);
  await asOwner(db);
  for (const table of ["venues", "staff", "invites", "tables", "rates"]) {
    assert.equal(await one(db, `select count(*)::int as r from venue.${table}`), 0, table);
  }
  await db.close();
});

test("money is whole cents in the venue's currency, and settings are checked", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await as(db, DEE);
  const addRate = (cents: number, currency = "CAD", peak: number | null = null) =>
    db.query("insert into venue.rates (venue_id, label, hourly_cents, peak_hourly_cents, currency) values ($1, 'R', $2, $3, $4)", [
      id,
      cents,
      peak,
      currency,
    ]);
  await refuses(() => addRate(-1), /check constraint/);
  await refuses(() => addRate(100, "CAD", -1), /check constraint/);
  await refuses(() => addRate(12.5), /invalid input syntax for type integer/);
  await refuses(() => addRate(1500, "USD"), /This venue charges in CAD, so its rates must be in CAD too, not USD/);
  await addRate(0);

  await refuses(() => db.query("update venue.venues set currency = 'USD'"), /has rates in CAD. Remove them before changing its currency/);
  await refuses(() => db.query("update venue.venues set timezone = 'Mars/Olympus'"), /Unknown time zone/);
  await refuses(() => db.query("update venue.venues set day_cutoff_hour = 24"), /check constraint/);
  await refuses(() => db.query("update venue.venues set tax_rate_bp = -1"), /check constraint/);
  await refuses(() => db.query("update venue.venues set peak_days = '{0}'"), /check constraint/);
  await refuses(() => db.query("update venue.venues set peak_start_hour = 18"), /check constraint/);
  await refuses(() => db.query("update venue.venues set peak_start_hour = 18, peak_end_hour = 18"), /check constraint/);
  await refuses(() => db.query("insert into venue.tables (venue_id, number) values ($1, 1)", [id]), /unique/);
  await refuses(() => db.query("insert into venue.tables (venue_id, number, size) values ($1, 2, '10ft')", [id]), /check constraint/);
  await refuses(() => db.query("insert into venue.tables (venue_id, number, status) values ($1, 2, 'occupied')", [id]), /check constraint/);

  // With no rates left, the currency can change, and new rates follow it.
  assert.equal(await changed(db, "delete from venue.rates"), 2);
  assert.equal(await changed(db, "update venue.venues set currency = 'USD'"), 1);
  await refuses(() => db.query("update venue.venues set currency = 'usd'"), /check constraint/);
  await addRate(1500, "USD");

  await as(db, BOB);
  await refuses(() => createVenue(db, "Nowhere", "Not/AZone"), /Unknown time zone/);
  await refuses(() => createVenue(db, "   "), /check constraint/);
  // Table numbers are per venue: Bob's hall has its own table 1.
  const b = await createVenue(db, "Bob's Billiards");
  await db.query("insert into venue.tables (venue_id, number) values ($1, 1)", [b]);
  await db.close();
});

test("a rate left without a currency takes its venue's, and a wrong one is refused in plain words", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await as(db, ANN);
  assert.equal(await changed(db, "delete from venue.rates"), 1);
  assert.equal(await changed(db, "update venue.venues set currency = 'USD'"), 1);

  await as(db, DEE);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1500)", [id]);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents, currency) values ($1, 'Peak', 2000, 'USD')", [id]);
  assert.deepEqual((await db.query("select label, currency from venue.rates order by label")).rows, [
    { label: "Peak", currency: "USD" },
    { label: "Standard", currency: "USD" },
  ]);
  const wrong = /This venue charges in USD, so its rates must be in USD too, not CAD\./;
  await refuses(
    () => db.query("insert into venue.rates (venue_id, label, hourly_cents, currency) values ($1, 'Old', 1500, 'CAD')", [id]),
    wrong,
  );
  await refuses(() => db.query("update venue.rates set currency = 'CAD' where label = 'Peak'"), wrong);
  // Setting it back to empty fills it again rather than failing.
  assert.equal(await changed(db, "update venue.rates set currency = null where label = 'Peak'"), 1);

  // Someone who isn't staff learns nothing about the venue: the policy refuses them first.
  await as(db, BOB);
  await refuses(
    () => db.query("insert into venue.rates (venue_id, label, hourly_cents, currency) values ($1, 'Mine', 1, 'CAD')", [id]),
    /row-level security/,
  );

  await asOwner(db);
  assert.deepEqual((await db.query("select label, currency from venue.rates order by label")).rows, [
    { label: "Peak", currency: "USD" },
    { label: "Standard", currency: "USD" },
  ]);
  // The key is still there behind the trigger.
  const { rows } = await db.query<{ n: number }>(`
    select count(*)::int as n from pg_constraint
     where conrelid = 'venue.rates'::regclass and contype = 'f' and confrelid = 'venue.venues'::regclass`);
  assert.equal(rows[0].n, 1);
  await db.close();
});

test("re-running the script takes away the old CAD default on a rate's currency", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await asOwner(db);
  // As an earlier run of the script left it.
  await db.exec("alter table venue.rates alter column currency set default 'CAD'");
  await db.exec("delete from venue.rates");
  await db.exec("update venue.venues set currency = 'USD'");
  await db.exec(VENUE_SCRIPT);
  assert.equal(
    await one(db, "select column_default as r from information_schema.columns where table_schema = 'venue' and table_name = 'rates' and column_name = 'currency'"),
    null,
  );
  await as(db, ANN);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1500)", [id]);
  assert.equal(await one(db, "select currency as r from venue.rates"), "USD");
  await db.close();
});

test("the script runs again cleanly, after all the others or on its own, and keeps everything", async () => {
  const db = await venueDatabase();
  const id = await hall(db);
  await asOwner(db);
  await db.exec(MIGRATION);
  await db.exec(VENUE_SCRIPT);

  await as(db, CAL);
  assert.equal(await one(db, "select venue.my_role($1) as r", [id]), "staff");
  assert.equal(await changed(db, "update venue.tables set status = 'inactive'"), 0, "the policies still hold");
  await as(db, ANN);
  assert.deepEqual((await db.query("select user_id, role from venue.staff order by user_id")).rows, [
    { user_id: ANN, role: "owner" },
    { user_id: CAL, role: "staff" },
    { user_id: DEE, role: "manager" },
  ]);
  assert.deepEqual((await db.query("select label, hourly_cents, currency from venue.rates")).rows, [
    { label: "Standard", hourly_cents: 1500, currency: "CAD" },
  ]);
  await as(db, null);
  await refuses(() => db.query("select * from venue.venues"), /permission denied/);
  await db.close();
});

// ---------------------------------------------------------------------------
// Table sessions and tabs (0006)
// ---------------------------------------------------------------------------

type Session = {
  id: string;
  venue_id: string;
  table_id: string | null;
  tab_id: string | null;
  rate_id: string | null;
  hourly_cents: number | null;
  peak_hourly_cents: number | null;
  currency: string;
  label: string | null;
  opened_by: string | null;
  closed_by: string | null;
  started_at: Date;
  ended_at: Date | null;
  source: string;
  event_id: string | null;
  match_id: string | null;
  timezone: string | null;
  peak_days: number[] | null;
  peak_start_hour: number | null;
  peak_end_hour: number | null;
};

/** Ann's hall from `hall`, with its table and rate ids. */
async function hallWithIds(db: PGlite) {
  const venueId = await hall(db);
  await asOwner(db);
  const tableId = await one<string>(db, "select id as r from venue.tables where venue_id = $1 and number = 1", [venueId]);
  const rateId = await one<string>(db, "select id as r from venue.rates where venue_id = $1", [venueId]);
  return { venueId, tableId, rateId };
}

const startSession = (db: PGlite, tableId: string, rateId: string | null, label: string | null = null, tabId: string | null = null) =>
  one<string>(db, "select venue.start_session($1, $2, $3, $4) as r", [tableId, rateId, label, tabId]);
const MISSING = "00000000-0000-4000-8000-000000000999";
const startTab = (db: PGlite, venueId: string, label: string | null) =>
  one<string>(db, "select venue.start_tab($1, $2) as r", [venueId, label]);
const endSession = async (db: PGlite, id: string) =>
  (await db.query<Session>("select * from venue.end_session($1)", [id])).rows[0];
const session = async (db: PGlite, id: string) =>
  (await db.query<Session>("select * from venue.sessions where id = $1", [id])).rows[0];
const moveSession = (db: PGlite, id: string, tableId: string | null, rateId: string | null = null) =>
  one<string>(db, "select venue.move_session($1, $2, $3) as r", [id, tableId, rateId]);

/** A second copy of the open table time, for the database's owner with the start trigger off. */
const COPY_OPEN_TABLE_TIME = `
  insert into venue.sessions (venue_id, table_id, tab_id, rate_id, hourly_cents, currency, timezone, peak_days)
  select venue_id, table_id, tab_id, rate_id, 1, currency, timezone, peak_days from venue.sessions
   where table_id is not null and ended_at is null`;

test("two starts on one table: the first wins and the second gets a plain error", async () => {
  const db = await venueDatabase();
  const { tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const first = await startSession(db, tableId, rateId, "Sam");
  await as(db, DEE);
  await refuses(() => startSession(db, tableId, rateId, "Pat"), /^Table 1 already has a session running\. End it before starting a new one\.$/);

  await asOwner(db);
  assert.deepEqual((await db.query("select id from venue.sessions where ended_at is null and table_id is not null")).rows, [{ id: first }]);
  // The unique index holds even if the trigger is out of the way.
  await db.exec("alter table venue.sessions disable trigger open_session");
  await refuses(() => db.query(COPY_OPEN_TABLE_TIME), /sessions_one_open_per_table/);
  await db.exec("alter table venue.sessions enable trigger open_session");

  // Once it ends, the table can start again.
  await as(db, CAL);
  await endSession(db, first);
  const second = await startSession(db, tableId, rateId);
  assert.notEqual(second, first);
  assert.equal((await session(db, second)).label, null, "a player's name is optional on table time");
  await db.close();
});

test("staff start and end table time, at the price the rate had when it started", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId, "  Sam  ");
  const started = await session(db, id);
  assert.deepEqual(
    {
      venue_id: started.venue_id,
      rate_id: started.rate_id,
      hourly_cents: started.hourly_cents,
      peak_hourly_cents: started.peak_hourly_cents,
      currency: started.currency,
      label: started.label,
      opened_by: started.opened_by,
      ended_at: started.ended_at,
      source: started.source,
    },
    { venue_id: venueId, rate_id: rateId, hourly_cents: 1500, peak_hourly_cents: null, currency: "CAD", label: "Sam", opened_by: CAL, ended_at: null, source: "walk_in" },
  );

  // The manager raises the rate mid-game. Sam still pays what the table cost when he sat down.
  await as(db, DEE);
  assert.equal(await changed(db, "update venue.rates set hourly_cents = 9999, peak_hourly_cents = 12000 where id = $1", [rateId]), 1);
  await as(db, CAL);
  const ended = await endSession(db, id);
  assert.equal(ended.hourly_cents, 1500);
  assert.equal(ended.peak_hourly_cents, null);
  assert.equal(ended.closed_by, CAL);
  assert.ok(ended.ended_at && ended.ended_at >= ended.started_at);

  // Deleting the rate keeps the price on record.
  await as(db, DEE);
  assert.equal(await changed(db, "delete from venue.rates where id = $1", [rateId]), 1);
  const kept = await session(db, id);
  assert.deepEqual([kept.rate_id, kept.hourly_cents, kept.currency], [null, 1500, "CAD"]);
  await db.close();
});

test("nobody sets their own price, start or end time, and nobody deletes a session", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, ANN);
  await refuses(
    () => db.query("insert into venue.sessions (table_id, rate_id, hourly_cents) values ($1, $2, 0)", [tableId, rateId]),
    /permission denied/,
  );
  await refuses(
    () => db.query("insert into venue.sessions (table_id, rate_id, started_at) values ($1, $2, now() - interval '1 day')", [tableId, rateId]),
    /permission denied/,
  );
  // A plain insert of the allowed columns follows the same rules as start_session.
  await db.query("insert into venue.sessions (table_id, rate_id) values ($1, $2)", [tableId, rateId]);
  const id = await one<string>(db, "select id as r from venue.sessions where table_id is not null");
  assert.equal((await session(db, id)).hourly_cents, 1500);
  assert.ok((await session(db, id)).tab_id, "and goes on a tab of its own");

  await refuses(() => db.query("update venue.sessions set hourly_cents = 0"), /permission denied/);
  await refuses(() => db.query("update venue.sessions set started_at = now() + interval '1 hour'"), /permission denied/);
  await refuses(() => db.query("update venue.sessions set closed_by = $1", [CAL]), /permission denied/);
  await refuses(() => db.query("delete from venue.sessions"), /permission denied/);
  // Ending it straight away with a time from the past still stamps now.
  assert.equal(await changed(db, "update venue.sessions set ended_at = '2000-01-01' where id = $1", [id]), 1);
  const ended = await session(db, id);
  assert.ok(ended.ended_at && ended.ended_at.getUTCFullYear() > 2000);
  assert.equal(ended.closed_by, ANN);

  // Even the database's owner cannot re-price or move a session.
  await asOwner(db);
  const moveInstead = /^A session's table, tab, price and start time can't change\. To change tables, move the session: that ends it here and starts it on the new table, on the same tab\.$/;
  await refuses(() => db.query("update venue.sessions set hourly_cents = 1 where id = $1", [id]), moveInstead);
  await refuses(() => db.query("update venue.sessions set table_id = null where id = $1", [id]), moveInstead);
  await refuses(() => db.query("update venue.sessions set rate_id = gen_random_uuid() where id = $1", [id]), moveInstead);
  await refuses(() => db.query("update venue.sessions set tab_id = null where id = $1", [id]), moveInstead);
  await refuses(() => db.query("update venue.sessions set peak_start_hour = 20, peak_end_hour = 2 where id = $1", [id]), moveInstead);
  await refuses(() => db.query("update venue.sessions set timezone = 'UTC' where id = $1", [id]), moveInstead);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where venue_id = $1", [venueId]), 2);
  await db.close();
});

test("ending twice is refused, for table time and for a tab", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId);
  const firstEnd = (await endSession(db, id)).ended_at;
  await refuses(() => endSession(db, id), /^This session has already ended\.$/);
  await refuses(() => db.query("update venue.sessions set ended_at = null where id = $1", [id]), /already ended/);
  await refuses(() => db.query("update venue.sessions set label = 'Late name' where id = $1", [id]), /already ended/);
  assert.deepEqual((await session(db, id)).ended_at, firstEnd);

  const tab = await startTab(db, venueId, "Bar");
  await endSession(db, tab);
  await refuses(() => endSession(db, tab), /^This tab is already closed\.$/);
  await refuses(() => endSession(db, "00000000-0000-4000-8000-000000000999"), /^That session was not found\.$/);
  await db.close();
});

test("ending twice inside one transaction is refused, though now() hasn't moved", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId);
  const tab = await startTab(db, venueId, "Bar");
  await db.exec("begin");
  await endSession(db, id);
  await refuses(() => endSession(db, id), /^This session has already ended\.$/);
  await db.exec("rollback");
  await db.exec("begin");
  await endSession(db, tab);
  await refuses(() => endSession(db, tab), /^This tab is already closed\.$/);
  await db.exec("rollback");

  // A plain update that writes the same end time again is refused too.
  await db.exec("begin");
  await db.query("update venue.sessions set ended_at = now() where id = $1", [id]);
  await refuses(() => db.query("update venue.sessions set ended_at = now() where id = $1", [id]), /^This session has already ended\.$/);
  await db.exec("rollback");
  await db.exec("begin");
  await db.query("update venue.sessions set ended_at = now() where id = $1", [id]);
  await refuses(() => db.query("update venue.sessions set label = label where id = $1", [id]), /^This session has already ended\.$/);
  await db.exec("rollback");

  // Deleting the rate still clears its link on an ended session.
  await endSession(db, id);
  await as(db, DEE);
  assert.equal(await changed(db, "delete from venue.rates where id = $1", [rateId]), 1);
  assert.equal((await session(db, id)).rate_id, null);
  await db.close();
});

test("a venue's currency can't change while a session or tab is open", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId);
  const tab = await startTab(db, venueId, "Bar");
  // With the rate gone, 0005's rates check no longer stands in the way.
  await as(db, DEE);
  await db.query("delete from venue.rates where id = $1", [rateId]);
  await refuses(
    () => db.query("update venue.venues set currency = 'USD' where id = $1", [venueId]),
    /^This venue has sessions or tabs open in CAD\. End them before changing its currency\.$/,
  );
  // Other settings still change while sessions are open.
  assert.equal(await changed(db, "update venue.venues set tax_rate_bp = 500, currency = 'CAD' where id = $1", [venueId]), 1);

  // Ending the table time leaves its tab open, so the currency still holds.
  await as(db, CAL);
  await endSession(db, id);
  await as(db, DEE);
  await refuses(() => db.query("update venue.venues set currency = 'USD' where id = $1", [venueId]), /tabs open in CAD/);
  await as(db, CAL);
  await endSession(db, (await session(db, id)).tab_id as string);
  await as(db, DEE);
  await refuses(() => db.query("update venue.venues set currency = 'USD' where id = $1", [venueId]), /tabs open in CAD/);
  await as(db, CAL);
  await endSession(db, tab);
  await as(db, DEE);
  assert.equal(await changed(db, "update venue.venues set currency = 'USD' where id = $1", [venueId]), 1);
  // Ended sessions keep the currency they were billed in.
  await as(db, CAL);
  assert.deepEqual((await db.query("select distinct currency from venue.sessions")).rows, [{ currency: "CAD" }]);
  await db.close();
});

test("a tab has no table, rate or price, and needs a name", async () => {
  const db = await venueDatabase();
  const { venueId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startTab(db, venueId, " Jordan's tab ");
  const tab = await session(db, id);
  assert.deepEqual(
    [tab.venue_id, tab.table_id, tab.rate_id, tab.hourly_cents, tab.peak_hourly_cents, tab.currency, tab.label, tab.opened_by],
    [venueId, null, null, null, null, "CAD", "Jordan's tab", CAL],
  );
  await refuses(() => startTab(db, venueId, "   "), /^Give the tab a name\.$/);
  await refuses(() => startTab(db, venueId, null), /^Give the tab a name\.$/);
  await refuses(() => startTab(db, venueId, "x".repeat(61)), /^A name can be at most 60 characters\.$/);
  await startTab(db, venueId, "x".repeat(60));
  await refuses(
    () => db.query("insert into venue.sessions (venue_id, rate_id, label) values ($1, $2, 'Bar')", [venueId, rateId]),
    /^A tab has no table, so it takes no rate\.$/,
  );
  // Renaming an open tab is fine; taking its name away is not.
  assert.equal(await changed(db, "update venue.sessions set label = ' Jordan ' where id = $1", [id]), 1);
  assert.equal((await session(db, id)).label, "Jordan");
  await refuses(() => db.query("update venue.sessions set label = '' where id = $1", [id]), /^A tab needs a name\.$/);
  // Two tabs can be open at once: only tables are one at a time.
  await startTab(db, venueId, "Another");
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where ended_at is null"), 3);
  await db.close();
});

test("an inactive or maintenance table, a missing or turned-off rate, can't start", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, DEE);
  await db.query("update venue.tables set status = 'inactive' where id = $1", [tableId]);
  await as(db, CAL);
  await refuses(() => startSession(db, tableId, rateId), /^Table 1 is inactive\. Make it available before starting a session\.$/);
  await as(db, DEE);
  await db.query("update venue.tables set status = 'maintenance' where id = $1", [tableId]);
  await as(db, CAL);
  await refuses(() => startSession(db, tableId, rateId), /^Table 1 is under maintenance\. Make it available before starting a session\.$/);
  await as(db, DEE);
  await db.query("update venue.tables set status = 'available' where id = $1", [tableId]);

  await as(db, CAL);
  await refuses(() => startSession(db, tableId, null), /^Pick a rate for table 1\.$/);
  await refuses(() => startSession(db, tableId, "00000000-0000-4000-8000-000000000999"), /^That rate was not found/);
  await refuses(() => startSession(db, tableId, rateId, "y".repeat(61)), /at most 60 characters/);
  await as(db, DEE);
  await db.query("update venue.rates set active = false where id = $1", [rateId]);
  await as(db, CAL);
  await refuses(() => startSession(db, tableId, rateId), /^The rate "Standard" is turned off\. Pick another rate\.$/);
  await refuses(() => startSession(db, "00000000-0000-4000-8000-000000000999", rateId), /^That table was not found\.$/);

  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where venue_id = $1", [venueId]), 0);
  await db.close();
});

test("another venue can't see, start, rename or end a venue's sessions", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId, "Sam");
  const tab = await startTab(db, venueId, "Bar");

  await as(db, BOB);
  const b = await createVenue(db, "Bob's Billiards");
  await db.query("insert into venue.tables (venue_id, number) values ($1, 1)", [b]);
  await db.query("insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1200)", [b]);
  const bobRate = await one<string>(db, "select id as r from venue.rates where venue_id = $1", [b]);
  const bobTable = await one<string>(db, "select id as r from venue.tables where venue_id = $1", [b]);

  assert.equal((await db.query("select 1 from venue.sessions")).rows.length, 0, "Bob sees none of Ann's sessions");
  await refuses(() => endSession(db, id), /^That session was not found\.$/);
  await refuses(() => endSession(db, tab), /^That session was not found\.$/);
  assert.equal(await changed(db, "update venue.sessions set label = 'Mine'"), 0);
  assert.equal(await changed(db, "update venue.sessions set ended_at = now()"), 0);
  await refuses(() => startSession(db, tableId, rateId), /^That table was not found\.$/);
  await refuses(() => startSession(db, tableId, bobRate), /^That table was not found\.$/);
  await refuses(() => startTab(db, venueId, "Sneaky"), /^You are not on this venue's staff\.$/);
  // His own rate on Ann's table, or Ann's rate on his table, is refused too.
  await refuses(() => startSession(db, bobTable, rateId), /^That rate was not found/);
  await refuses(
    () => db.query("insert into venue.sessions (venue_id, table_id, rate_id) values ($1, $2, $3)", [venueId, bobTable, bobRate]),
    /^That table was not found\.$/,
  );

  // A signed-in user on no staff at all is refused the same way.
  await as(db, EVE);
  await refuses(() => startSession(db, tableId, rateId), /^That table was not found\.$/);
  assert.equal((await db.query("select 1 from venue.sessions")).rows.length, 0);

  await asOwner(db);
  const { rows } = await db.query<{ label: string; tab: boolean; ended_at: Date | null }>(
    "select label, table_id is null as tab, ended_at from venue.sessions order by label, tab",
  );
  assert.deepEqual(rows, [
    { label: "Bar", tab: true, ended_at: null },
    { label: "Sam", tab: false, ended_at: null },
    { label: "Sam", tab: true, ended_at: null },
  ]);
  await db.close();
});

test("a table with sessions on record is kept; deleting the venue takes everything", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  await endSession(db, await startSession(db, tableId, rateId));
  await startTab(db, venueId, "Bar");
  await as(db, DEE);
  await db.query("insert into venue.tables (venue_id, number) values ($1, 2)", [venueId]);
  assert.equal(await changed(db, "delete from venue.tables where number = 2"), 1, "a table with no history can go");
  await refuses(() => db.query("delete from venue.tables where id = $1", [tableId]), /^Table 1 has sessions on record\. Set it to inactive instead of deleting it\.$/);

  await as(db, ANN);
  assert.equal(await changed(db, "delete from venue.venues where id = $1", [venueId]), 1);
  await asOwner(db);
  for (const table of ["venues", "staff", "tables", "rates", "sessions"]) {
    assert.equal(await one(db, `select count(*)::int as r from venue.${table}`), 0, table);
  }
  await db.close();
});

test("table time goes on a tab, its own or an open one; ending it keeps the tab; closing the tab stops the clock", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, DEE);
  const table2 = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 2) returning id as r", [venueId]);
  await as(db, BOB);
  const bobsTab = await startTab(db, await createVenue(db, "Bob's Billiards"), "Bob's bar");

  // With no tab given, one opens for it, named after the player or else the table.
  await as(db, CAL);
  const sam = await startSession(db, tableId, rateId, "Sam");
  const samTab = await session(db, (await session(db, sam)).tab_id as string);
  assert.deepEqual(
    [samTab.venue_id, samTab.table_id, samTab.tab_id, samTab.label, samTab.currency, samTab.hourly_cents, samTab.opened_by, samTab.ended_at],
    [venueId, null, null, "Sam", "CAD", null, CAL, null],
  );
  const nameless = await startSession(db, table2, rateId);
  assert.equal((await session(db, (await session(db, nameless)).tab_id as string)).label, "Table 2");

  // Stopping the clock leaves the bill open for the bar.
  await endSession(db, sam);
  assert.equal((await session(db, samTab.id)).ended_at, null);

  // A walk-up tab gets a table later, on the same bill.
  const jordan = await startTab(db, venueId, "Jordan");
  const play = await startSession(db, tableId, rateId, null, jordan);
  assert.equal((await session(db, play)).tab_id, jordan);

  // Closing the tab ends its table time in the same step.
  const closed = await endSession(db, jordan);
  const stopped = await session(db, play);
  assert.deepEqual([stopped.ended_at, stopped.closed_by], [closed.ended_at, CAL]);

  // Only an open tab at this venue takes table time.
  await refuses(() => startSession(db, tableId, rateId, null, jordan), /^The tab "Jordan" is closed\. Pick an open tab, or start the table on a new one\.$/);
  await refuses(() => startSession(db, tableId, rateId, null, nameless), /^That tab was not found\. Pick an open tab at this venue\.$/);
  await refuses(() => startSession(db, tableId, rateId, null, MISSING), /^That tab was not found\. Pick an open tab at this venue\.$/);
  await refuses(() => startSession(db, tableId, rateId, null, bobsTab), /^That tab was not found\. Pick an open tab at this venue\.$/);
  await refuses(
    () => db.query("insert into venue.sessions (venue_id, label, tab_id) values ($1, 'Side', $2)", [venueId, samTab.id]),
    /^Only table time goes on a tab\. Pick a table\.$/,
  );
  // The refused starts left no tab behind.
  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where venue_id = $1 and table_id is null", [venueId]), 3);
  await db.close();
});

test("moving players to another table keeps them on the same tab, all or nothing", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, DEE);
  const table2 = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 2) returning id as r", [venueId]);
  const table3 = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 3) returning id as r", [venueId]);
  const barBox = await one<string>(db, "insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Bar box', 900) returning id as r", [venueId]);
  await as(db, CAL);
  const sam = await startSession(db, tableId, rateId, "Sam");
  const tab = (await session(db, sam)).tab_id as string;
  await startSession(db, table3, rateId, "Pat");

  // Table 3 is busy: refused, and Sam's clock keeps running on table 1.
  await refuses(() => moveSession(db, sam, table3), /^Table 3 already has a session running\. End it before starting a new one\.$/);
  assert.equal((await session(db, sam)).ended_at, null);
  await refuses(() => moveSession(db, sam, tableId), /^Pick a different table to move to\.$/);
  await refuses(() => moveSession(db, sam, null), /^Pick a table\.$/);
  await refuses(() => moveSession(db, tab, table2), /^A tab has no table to move\. Start a table on the tab instead\.$/);
  assert.equal((await session(db, sam)).ended_at, null);

  // Moved to the bar box at its own rate: same name, same tab, no gap on the bill.
  const moved = await moveSession(db, sam, table2, barBox);
  const before = await session(db, sam);
  const after = await session(db, moved);
  assert.equal(before.closed_by, CAL);
  assert.deepEqual(before.ended_at, after.started_at);
  assert.deepEqual(
    [after.table_id, after.tab_id, after.label, after.rate_id, after.hourly_cents, after.ended_at],
    [table2, tab, "Sam", barBox, 900, null],
  );
  // With no rate given, it stays on the rate it was on.
  const back = await moveSession(db, moved, tableId);
  assert.deepEqual([(await session(db, back)).rate_id, (await session(db, back)).hourly_cents], [barBox, 900]);
  await refuses(() => moveSession(db, sam, table3), /^This session has already ended\. Start a table on its tab instead\.$/);

  // Another venue can't find it.
  await as(db, BOB);
  await refuses(() => moveSession(db, back, table2), /^That session was not found\.$/);
  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where tab_id = $1", [tab]), 3, "three stretches of play on one bill");
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where venue_id = $1 and table_id is null", [venueId]), 2, "Sam's tab and Pat's");
  await db.close();
});

test("a move stays at the venue, says so when the tab is closed, and keeps the tab's table name and match link", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, DEE);
  const table2 = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 2) returning id as r", [venueId]);
  const table3 = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 3) returning id as r", [venueId]);
  // Ann owns Bob's Billiards too, so she can see its table; Cal can't.
  await as(db, BOB);
  const b = await createVenue(db, "Bob's Billiards");
  const bTable = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 1) returning id as r", [b]);
  const bRate = await one<string>(db, "insert into venue.rates (venue_id, label, hourly_cents) values ($1, 'Standard', 1200) returning id as r", [b]);
  const invite = await createInvite(db, b, "owner");
  await as(db, ANN);
  await acceptInvite(db, invite);

  // A table at another venue: refused in words about the table, and the clock runs on.
  await as(db, CAL);
  const auto = await startSession(db, tableId, rateId);
  const autoTab = (await session(db, auto)).tab_id as string;
  await as(db, ANN);
  await refuses(() => moveSession(db, auto, bTable, bRate), /^Players can only move to a table at this venue\.$/);
  await as(db, CAL);
  await refuses(() => moveSession(db, auto, bTable, bRate), /^That table was not found\.$/);
  await refuses(() => moveSession(db, auto, MISSING), /^That table was not found\.$/);
  assert.equal((await session(db, auto)).ended_at, null);

  // A tab named after its table follows its players to the new table.
  assert.equal((await session(db, autoTab)).label, "Table 1");
  const onTwo = await moveSession(db, auto, table2);
  assert.equal((await session(db, autoTab)).label, "Table 2");
  assert.equal((await session(db, onTwo)).label, null);
  // A tab with a player's name keeps it.
  const sam = await startSession(db, tableId, rateId, "Sam");
  const samTab = (await session(db, sam)).tab_id as string;
  await moveSession(db, sam, table3);
  assert.equal((await session(db, samTab)).label, "Sam");

  // Once the tab is closed there's nothing to move, and the error doesn't send
  // them back to that tab.
  await endSession(db, autoTab);
  await refuses(
    () => moveSession(db, onTwo, tableId),
    /^The tab "Table 2" is closed, so there is no table time to move\. Start the table on a new tab instead\.$/,
  );
  assert.equal(await one(db, "select count(*)::int as r from venue.sessions where table_id = $1 and ended_at is null", [tableId]), 0);
  // And that advice works.
  await startSession(db, tableId, rateId);

  // A stretch a tournament match put on the table keeps its match on the new table.
  await asOwner(db);
  await db.query("insert into public.tournaments (id, state) values ('ev1', '{}')");
  await db.exec("alter table venue.sessions disable trigger change_session");
  const match = await one<string>(db, "select id as r from venue.sessions where table_id = $1 and ended_at is null", [tableId]);
  await db.query("update venue.sessions set source = 'match', event_id = 'ev1', match_id = 'm7' where id = $1", [match]);
  await db.exec("alter table venue.sessions enable trigger change_session");
  await as(db, CAL);
  const movedMatch = await session(db, await moveSession(db, match, table2));
  assert.deepEqual(
    [movedMatch.source, movedMatch.event_id, movedMatch.match_id, movedMatch.opened_by],
    ["match", "ev1", "m7", CAL],
  );
  // A walk-in stays a walk-in.
  const samOnThree = await one<string>(db, "select id as r from venue.sessions where table_id = $1 and ended_at is null", [table3]);
  const samMoved = await session(db, await moveSession(db, samOnThree, tableId));
  assert.deepEqual([samMoved.source, samMoved.event_id, samMoved.match_id], ["walk_in", null, null]);
  await db.close();
});

test("a table with sessions stays at its venue, and stays available while one runs", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, BOB);
  const b = await createVenue(db, "Bob's Billiards");
  const invite = await createInvite(db, b, "owner");
  await as(db, ANN);
  await acceptInvite(db, invite);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId);

  await as(db, DEE);
  for (const status of ["inactive", "maintenance"]) {
    await refuses(
      () => db.query("update venue.tables set status = $1 where id = $2", [status, tableId]),
      new RegExp(`^Table 1 has a session running\\. End it or move it to another table before setting the table to ${status}\\.$`),
    );
  }
  assert.equal(await changed(db, "update venue.tables set name = 'Corner' where id = $1", [tableId]), 1, "other changes still go");
  await as(db, ANN);
  const stays = /^Table 1 has sessions on record at this venue, so it can't move to another one\. Add it there as a new table\.$/;
  await refuses(() => db.query("update venue.tables set venue_id = $1, number = 7 where id = $2", [b, tableId]), stays);

  // Once it ends the table can go out of service, but it never leaves the venue.
  await as(db, CAL);
  await endSession(db, id);
  await as(db, DEE);
  assert.equal(await changed(db, "update venue.tables set status = 'maintenance' where id = $1", [tableId]), 1);
  await as(db, ANN);
  await refuses(() => db.query("update venue.tables set venue_id = $1, number = 7 where id = $2", [b, tableId]), stays);
  // A table with no history can still move.
  const fresh = await one<string>(db, "insert into venue.tables (venue_id, number) values ($1, 2) returning id as r", [venueId]);
  assert.equal(await changed(db, "update venue.tables set venue_id = $1 where id = $2", [b, fresh]), 1);

  // The key from session to table and venue holds even with the trigger off.
  await asOwner(db);
  await db.exec("alter table venue.tables disable trigger check_table_change");
  await refuses(() => db.query("update venue.tables set venue_id = $1, number = 7 where id = $2", [b, tableId]), /sessions_table_at_venue/);
  await db.exec("alter table venue.tables enable trigger check_table_change");
  await db.close();
});

test("table time keeps the peak hours and time zone it started under", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, DEE);
  await db.query("update venue.venues set peak_days = '{5,6}', peak_start_hour = 20, peak_end_hour = 2 where id = $1", [venueId]);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId, "Sam");
  const snapshot = (s: Session) => [s.timezone, s.peak_days, s.peak_start_hour, s.peak_end_hour];
  assert.deepEqual(snapshot(await session(db, id)), ["America/Toronto", [5, 6], 20, 2]);
  assert.deepEqual(snapshot(await session(db, (await session(db, id)).tab_id as string)), [null, null, null, null], "a tab has no clock");

  // The manager changes the peak hours and the time zone mid-game; Sam's bill doesn't move.
  await as(db, DEE);
  await db.query("update venue.venues set peak_days = '{1}', peak_start_hour = 18, peak_end_hour = 23, timezone = 'America/Vancouver' where id = $1", [venueId]);
  await as(db, CAL);
  assert.deepEqual(snapshot(await endSession(db, id)), ["America/Toronto", [5, 6], 20, 2]);
  // A venue with no peak hours copies none.
  await as(db, DEE);
  await db.query("update venue.venues set peak_days = '{}', peak_start_hour = null, peak_end_hour = null where id = $1", [venueId]);
  await as(db, CAL);
  assert.deepEqual(snapshot(await session(db, await startSession(db, tableId, rateId))), ["America/Vancouver", [], null, null]);
  await db.close();
});

test("who opened or closed a session, its source and its tournament link can only be cleared", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId);
  await endSession(db, id);
  const tab = await startTab(db, venueId, "Bar");
  await asOwner(db);
  await db.query("insert into public.tournaments (id, state) values ('ev1', '{}')");
  const record = /^Who opened or closed a session, and the tournament match it came from, can't be changed\.$/;
  await refuses(() => db.query("update venue.sessions set opened_by = $1 where id = $2", [DEE, id]), record);
  await refuses(() => db.query("update venue.sessions set closed_by = $1 where id = $2", [DEE, id]), record);
  await refuses(() => db.query("update venue.sessions set closed_by = $1 where id = $2", [DEE, tab]), record);
  await refuses(() => db.query("update venue.sessions set source = 'match' where id = $1", [id]), record);
  await refuses(() => db.query("update venue.sessions set event_id = 'ev1' where id = $1", [tab]), record);
  // Deleting the user still clears them.
  await db.query("delete from auth.users where id = $1", [CAL]);
  assert.deepEqual([(await session(db, id)).opened_by, (await session(db, id)).closed_by], [null, null]);
  await db.close();
});

test("the sessions script runs again cleanly and keeps open sessions open", async () => {
  const db = await venueDatabase();
  const { venueId, tableId, rateId } = await hallWithIds(db);
  await as(db, CAL);
  const id = await startSession(db, tableId, rateId, "Sam");
  await startTab(db, venueId, "Bar");
  await asOwner(db);
  await db.exec(MIGRATION);
  await db.exec(SESSIONS_SCRIPT);

  await as(db, CAL);
  assert.equal((await db.query("select 1 from venue.sessions where ended_at is null")).rows.length, 3, "the table time, its tab and the bar tab");
  await refuses(() => startSession(db, tableId, rateId), /already has a session running/);
  assert.equal((await endSession(db, id)).hourly_cents, 1500);
  await asOwner(db);
  assert.equal(await one(db, "select count(*)::int as r from pg_proc where proname = 'start_session'"), 1, "the old three-argument start_session is gone");
  await as(db, CAL);
  await as(db, null);
  await refuses(() => db.query("select * from venue.sessions"), /permission denied/);
  await db.close();
});
