// Runs every migration, 0005_venue.sql included, on PGlite and checks who can
// see and change a venue, its staff, invites, tables and rates.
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
  for (const table of ["venues", "staff", "invites", "tables", "rates"]) {
    await refuses(() => db.query(`select * from venue.${table}`), /permission denied/);
  }
  await refuses(() => db.query("select venue.my_role($1)", [id]), /permission denied/);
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
    ["accept_invite", "create_invite", "create_venue", "has_role", "my_role"],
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
    ["invites", "rates", "staff", "tables", "venues"].map((t) => [t, true]),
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
