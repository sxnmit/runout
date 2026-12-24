// 0224_venue_archive.sql (PR 360 review, blockers 1 and 2; the lead's decision
// of Dec 24, "venue delete when POS money records exist"): a venue with money
// records (a cash payment, a $0 close) is archived when deleted, never
// deleted and never a raw database error; one with none deletes as before.
// Also checked: an archived venue is closed to its old staff and refuses new
// tabs, staff and changes; a sole owner can delete their account once the
// venue is archived, and the money records keep their facts with who took
// them cleared; an archived venue's name is no longer answered to the public;
// cash in a USD venue stays exact while CAD rounds to 5 cents (Q8, blocker 3);
// and 0224 runs twice with no row changed.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const ARCHIVE_SCRIPT = readFileSync(new URL("../supabase/migrations/0224_venue_archive.sql", import.meta.url), "utf8");

const ANN = "00000000-0000-4000-8000-00000000000a"; // the hall's only owner
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff at the hall
const EVE = "00000000-0000-4000-8000-00000000000e"; // owns Elsewhere (USD)
const HALL = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const T1 = "11000000-0000-4000-8000-000000000001";
const R1 = "12000000-0000-4000-8000-000000000001";
const COLA = "13000000-0000-4000-8000-000000000001";
const ODD = "13000000-0000-4000-8000-000000000009"; // Elsewhere's $2.51 item: not on a 5-cent mark
const PROFILE = "15000000-0000-4000-8000-000000000001";
const PLAN = "16000000-0000-4000-8000-000000000001";
const ARCHIVED = /This venue is archived/;

const SEED = `
  insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${EVE}');
  insert into venue.venues (id, name, timezone, currency, tax_rate_bp, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', 'CAD', 1300, '{}', null, null),
    ('${OTHER}', 'Elsewhere', 'America/New_York', 'USD', 0, '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${CAL}', 'staff'), ('${OTHER}', '${EVE}', 'owner');
  insert into venue.tables (id, venue_id, number) values ('${T1}', '${HALL}', 1);
  insert into venue.rates (id, venue_id, label, hourly_cents) values ('${R1}', '${HALL}', 'Standard', 1200);
  insert into venue.menu_items (id, venue_id, name, price_cents) values ('${COLA}', '${HALL}', 'Cola', 300), ('${ODD}', '${OTHER}', 'Odd soda', 251);
  insert into venue.invites (venue_id, role, token_hash, created_by) values ('${HALL}', 'staff', repeat('a', 64), '${ANN}');
  insert into public.membership_plans (id, venue_id, name, price_cents, currency, "interval", active) values ('${PLAN}', '${HALL}', 'Monthly', 2000, 'CAD', 'month', false);
  insert into public.tournaments (id, state) values ('ev-archive-1', '{}'::jsonb);
  insert into public.event_venues (event_id, venue_id, set_by) values ('ev-archive-1', '${HALL}', '${ANN}');
  insert into public.venue_profiles (id, name, address_line, city, city_key, venue_id) values ('${PROFILE}', 'Shy Lounge', '1 Main St', 'Toronto', 'toronto', '${HALL}');
`;

const json = <T>(r: unknown) => (typeof r === "string" ? JSON.parse(r) : r) as T;

/** Runs `sql` as the server's login, in its own transaction. */
const server = (db: PGlite, sql: string, params: unknown[]) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    return (await tx.query<{ r: unknown }>(sql, params)).rows[0].r;
  });

/** Runs `sql` through the app's signed-in role as `user` (0005's old path). */
const asUser = <T = Record<string, unknown>>(db: PGlite, user: string, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await tx.query("set local role authenticated");
    const r = await tx.query<T>(sql, params);
    return { rows: r.rows, affected: r.affectedRows ?? 0 };
  });

/** The owner deletes the venue the old way; the number of rows deleted. */
const ownerDeletes = async (db: PGlite, owner: string, venue: string) => (await asUser(db, owner, "delete from venue.venues where id = $1", [venue])).affected;

const openTab = async (db: PGlite, venue: string, user: string, label = "Bob") =>
  json<{ tabId: string }>(await server(db, "select public.server_floor_tab_open($1::uuid, $2::uuid, $3) as r", [venue, user, label])).tabId;

const addLine = (db: PGlite, venue: string, user: string, tab: string, item: string) =>
  server(db, "select public.server_tab_line_add($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1) as r", [venue, user, tab, item]);

type Amounts = { tip: number; table: number; items: number; tax: number; rounding: number; total: number; tendered: number };

/** begin then cash for `tab`, in one transaction as the store runs them. */
const payCash = (db: PGlite, venue: string, user: string, tab: string, key: string, a: Amounts) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query("select public.server_checkout_begin($1::uuid, $2::uuid, $3::uuid)", [venue, user, tab]);
    const args = [a.tip, a.table, a.items, a.tax, a.rounding, a.total, a.tendered];
    return json<Record<string, unknown>>(
      (await tx.query<{ r: unknown }>("select public.server_checkout_cash($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11) as r", [venue, user, tab, key, ...args])).rows[0].r,
    );
  });

/** begin then close_empty for a $0 tab. */
const closeEmpty = (db: PGlite, venue: string, user: string, tab: string, key: string) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query("select public.server_checkout_begin($1::uuid, $2::uuid, $3::uuid)", [venue, user, tab]);
    return (await tx.query<{ r: unknown }>("select public.server_checkout_close_empty($1::uuid, $2::uuid, $3::uuid, $4) as r", [venue, user, tab, key])).rows[0].r;
  });

/** A cola ($3.00 + 13% = $3.39) paid in cash at the hall by `user`: $3.40, a +1 rounding row. */
const COLA_CASH: Amounts = { tip: 0, table: 0, items: 300, tax: 39, rounding: 1, total: 340, tendered: 500 };
async function paidCola(db: PGlite, user = CAL) {
  const tab = await openTab(db, HALL, user);
  await addLine(db, HALL, user, tab, COLA);
  return { tab, receipt: await payCash(db, HALL, user, tab, "cola-key-0001", COLA_CASH) };
}

async function seeded() {
  const db = await freshDatabase();
  await db.exec(SEED);
  return db;
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r;

/** What is left of the hall, read as the table's owner. */
async function hallState(db: PGlite, venue = HALL) {
  return (
    await db.query<Record<string, number | boolean>>(
      `select exists (select 1 from venue.venues where id = $1) as venue,
              coalesce((select archived_at is not null from venue.venues where id = $1), false) as archived,
              (select count(*) from venue.staff where venue_id = $1)::int as staff,
              (select count(*) from venue.invites where venue_id = $1)::int as invites,
              (select count(*) from venue.tables where venue_id = $1)::int as tables,
              (select count(*) from venue.rates where venue_id = $1)::int as rates,
              (select count(*) from venue.sessions where venue_id = $1)::int as sessions,
              (select count(*) from venue.menu_items where venue_id = $1)::int as items,
              (select count(*) from venue.order_lines where venue_id = $1)::int as lines,
              (select count(*) from venue.payments where venue_id = $1)::int as payments,
              (select count(*) from venue.ledger_entries where venue_id = $1)::int as ledger,
              (select count(*) from venue.empty_tab_closes where venue_id = $1)::int as closes,
              (select count(*) from public.membership_plans where venue_id = $1)::int as plans,
              (select count(*) from public.event_venues where venue_id = $1)::int as event_links,
              (select count(*) from public.venue_profiles where venue_id = $1)::int as profile_links`,
      [venue],
    )
  ).rows[0];
}

/** Every money row, as text: what "kept as written" compares. */
const moneyRows = async (db: PGlite) =>
  JSON.stringify(
    (
      await db.query(
        `select (select coalesce(jsonb_agg(to_jsonb(p) - 'created_by' order by p.id), '[]') from venue.payments p)::text as payments,
                (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from venue.ledger_entries l)::text as ledger,
                (select coalesce(jsonb_agg(to_jsonb(c) - 'closed_by' order by c.id), '[]') from venue.empty_tab_closes c)::text as closes`,
      )
    ).rows[0],
  );

test("deleting a venue after a cash payment archives it: no error, the money records and what they stand on stay, everything else a delete takes goes", async () => {
  const db = await seeded();
  const { receipt } = await paidCola(db);
  assert.equal(receipt.totalCents, 340);
  const money = await moneyRows(db);

  assert.equal(await ownerDeletes(db, ANN, HALL), 0, "the delete goes through with no error, and deletes no row");
  assert.deepEqual(await hallState(db), {
    venue: true,
    archived: true,
    staff: 0,
    invites: 0,
    tables: 1,
    rates: 1,
    sessions: 1,
    items: 1,
    lines: 1,
    payments: 1,
    ledger: 3,
    closes: 0,
    plans: 0,
    event_links: 0,
    profile_links: 0,
  });
  assert.equal(await moneyRows(db), money, "the payment and its ledger rows are as written");
  assert.equal(await one(db, "select count(*)::int as r from public.venue_profiles where id = $1", [PROFILE]), 1, "the hall page stays, unlinked, as on a delete");
  assert.deepEqual(await hallState(db, OTHER), { ...(await hallState(db, OTHER)), venue: true, archived: false, staff: 1 }, "Elsewhere is untouched");

  // A second delete, through the app or as the table's owner, keeps it archived.
  assert.equal(await ownerDeletes(db, ANN, HALL), 0);
  await db.query("delete from venue.venues where id = $1", [HALL]);
  assert.equal((await hallState(db)).archived, true, "still there, still archived");
  assert.equal(await moneyRows(db), money);
  await db.close();
});

test("deleting a venue after only a $0 close archives it, with no raw foreign key error", async () => {
  const db = await seeded();
  const tab = await openTab(db, HALL, CAL);
  await closeEmpty(db, HALL, CAL, tab, "empty-key-0001");
  assert.equal(await ownerDeletes(db, ANN, HALL), 0, "no error");
  const s = await hallState(db);
  assert.deepEqual([s.venue, s.archived, s.staff, s.closes, s.payments, s.ledger], [true, true, 0, 1, 0, 0]);
  await db.close();
});

test("an archived venue is hidden from and closed to its old staff, and refuses new tabs, staff and changes", async () => {
  const db = await seeded();
  const { tab } = await paidCola(db);
  const open = await openTab(db, HALL, CAL, "Still open");
  await ownerDeletes(db, ANN, HALL);

  for (const user of [ANN, CAL]) {
    assert.deepEqual((await asUser(db, user, "select id from venue.venues")).rows, [], "the old path lists no venue");
    assert.deepEqual((await asUser(db, user, "select * from venue.sessions")).rows, [], "nor its tabs");
    assert.equal((await asUser<{ r: string | null }>(db, user, "select venue.my_role($1) as r", [HALL])).rows[0].r, null, "no role there");
    assert.deepEqual((await db.query("select * from public.server_my_venues($1)", [user])).rows, [], "the server lists no venue for them");
    await assert.rejects(openTab(db, HALL, user, "New"), (e: { code?: string }) => e.code === "42501", "the server refuses a new tab (42501, answered as not found)");
    await assert.rejects(addLine(db, HALL, user, open, COLA), (e: { code?: string }) => e.code === "42501", "and a line on a tab left open");
    await assert.rejects(
      server(db, "select public.server_payment_receipt($1::uuid, $2::uuid, (select id from venue.payments limit 1)) as r", [HALL, user]),
      (e: { code?: string }) => e.code === "42501",
      "and a receipt",
    );
    await assert.rejects(asUser(db, user, "select venue.start_tab($1, 'Old path')", [HALL]), "the old path's new tab is refused");
    assert.equal((await asUser(db, user, "update venue.venues set name = 'Renamed' where id = $1", [HALL])).affected, 0, "the old path changes nothing");
  }
  await assert.rejects(asUser(db, ANN, "select venue.create_invite($1, 'staff')", [HALL]), /Only an owner/);

  // Even as the table's owner, past every role check, nothing is added or changed.
  await assert.rejects(db.query("insert into venue.staff (venue_id, user_id, role) values ($1, $2, 'owner')", [HALL, EVE]), ARCHIVED);
  await assert.rejects(db.query("insert into venue.invites (venue_id, role, token_hash) values ($1, 'owner', repeat('b', 64))", [HALL]), ARCHIVED);
  await assert.rejects(db.query("insert into venue.tables (venue_id, number) values ($1, 2)", [HALL]), ARCHIVED);
  await assert.rejects(db.query("update venue.tables set status = 'inactive' where venue_id = $1", [HALL]), ARCHIVED);
  await assert.rejects(db.query("delete from venue.rates where venue_id = $1", [HALL]), ARCHIVED);
  await assert.rejects(db.query("update venue.venues set name = 'Renamed', archived_at = null where id = $1", [HALL]), ARCHIVED);
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [ANN]);
      await tx.query("insert into venue.sessions (venue_id, label) values ($1, 'Sneaky')", [HALL]);
    }),
    "no new tab, even past the role checks",
  );
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [ANN]);
  await assert.rejects(db.query("update venue.sessions set ended_at = now() where id = $1", [open]), ARCHIVED, "a tab left open stays as it is");
  await assert.rejects(db.query("update venue.sessions set label = 'Renamed' where id = $1", [open]), ARCHIVED);
  await assert.rejects(db.query("update venue.sessions set label = 'Renamed' where id = $1", [tab]), "the paid tab too (closed, so refused before the archive check)");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await assert.rejects(
    db.query("insert into venue.order_lines (venue_id, tab_id, menu_item_id, name, quantity, unit_price_cents) values ($1, $2, $3, 'Cola', 1, 300)", [HALL, open, COLA]),
    "no new line",
  );

  // The public no longer hears its name.
  assert.equal(await one(db, "select public.server_rankings_venue($1) as r", [HALL]), null);
  assert.deepEqual((await db.query("select * from public.server_memberships_venue($1)", [HALL])).rows, []);
  assert.equal(await one(db, "select public.server_rankings_venue($1) as r", [OTHER]), "Elsewhere", "an open venue's name is still answered");
  assert.deepEqual((await db.query("select * from public.server_memberships_venue($1)", [OTHER])).rows, [{ name: "Elsewhere", currency: "USD" }]);
  await db.close();
});

test("a sole owner can delete their account once the venue is archived: the money records keep their facts, who took them is cleared", async () => {
  const db = await seeded();
  // The owner takes the cash and closes a $0 tab; staff opened the tabs.
  await paidCola(db, ANN);
  const empty = await openTab(db, HALL, ANN);
  await closeEmpty(db, HALL, ANN, empty, "empty-key-0002");
  const money = await moneyRows(db);
  await assert.rejects(db.query("delete from auth.users where id = $1", [ANN]), /at least one owner/, "while the venue is open, as before");

  assert.equal(await ownerDeletes(db, ANN, HALL), 0);
  await db.query("delete from auth.users where id = $1", [ANN]);
  await db.query("delete from auth.users where id = $1", [CAL]);
  assert.equal(await one(db, "select count(*)::int as r from auth.users where id in ($1, $2)", [ANN, CAL]), 0, "both accounts are gone");
  const who = (
    await db.query<Record<string, number>>(
      `select (select count(*) from venue.payments where created_by is not null)::int as payments,
              (select count(*) from venue.empty_tab_closes where closed_by is not null)::int as closes,
              (select count(*) from venue.sessions where opened_by is not null or closed_by is not null)::int as sessions,
              (select count(*) from venue.order_lines where added_by is not null)::int as lines`,
    )
  ).rows[0];
  assert.deepEqual(who, { payments: 0, closes: 0, sessions: 0, lines: 0 }, "no money record points at a person any more");
  assert.equal(await moneyRows(db), money, "every amount, key, time and day is as written");
  assert.equal((await hallState(db)).archived, true);
  await db.close();
});

test("a venue with no money records still deletes as before, open tabs, lines, staff and all", async () => {
  const db = await seeded();
  const tab = await openTab(db, HALL, CAL);
  await addLine(db, HALL, CAL, tab, COLA);
  const theirs = await openTab(db, OTHER, EVE);
  await addLine(db, OTHER, EVE, theirs, ODD);
  assert.equal(await ownerDeletes(db, ANN, HALL), 1, "deleted");
  assert.equal(await ownerDeletes(db, EVE, OTHER), 1, "deleted");
  for (const v of [HALL, OTHER]) {
    const s = await hallState(db, v);
    assert.deepEqual(Object.values(s).filter((x) => x !== 0 && x !== false), [], `nothing of ${v} is left`);
  }
  assert.equal(await one(db, "select count(*)::int as r from public.venue_profiles where id = $1 and venue_id is null", [PROFILE]), 1, "the hall page is unlinked");
  // The sole owner then deletes their account, as before.
  await db.query("delete from auth.users where id = $1", [ANN]);
  await db.close();
});

test("Q8: a USD venue's cash total stays exact to the cent, while the same kind of total in CAD rounds to 5 cents", async () => {
  const db = await seeded();
  // Elsewhere (USD, no tax): $2.51 is taken as $2.51; a rounded $2.50 is refused.
  const usd = await openTab(db, OTHER, EVE);
  await addLine(db, OTHER, EVE, usd, ODD);
  const exact: Amounts = { tip: 0, table: 0, items: 251, tax: 0, rounding: 0, total: 251, tendered: 300 };
  await assert.rejects(payCash(db, OTHER, EVE, usd, "usd-key-0001", { ...exact, rounding: -1, total: 250 }), /cash rounding/, "USD is never rounded");
  const r = await payCash(db, OTHER, EVE, usd, "usd-key-0002", exact);
  assert.deepEqual([r.currency, r.totalCents, r.roundingCents, r.changeCents], ["USD", 251, 0, 49]);
  assert.deepEqual(
    (await db.query("select kind from venue.ledger_entries where venue_id = $1 order by kind", [OTHER])).rows.map((x) => (x as { kind: string }).kind),
    ["item"],
    "no rounding row in USD",
  );
  // The hall (CAD): $3.39 has to be taken as $3.40.
  const cad = await openTab(db, HALL, CAL);
  await addLine(db, HALL, CAL, cad, COLA);
  await assert.rejects(payCash(db, HALL, CAL, cad, "cad-key-0001", { ...COLA_CASH, rounding: 0, total: 339 }), /cash rounding/, "CAD rounds");
  const c = await payCash(db, HALL, CAL, cad, "cad-key-0002", COLA_CASH);
  assert.deepEqual([c.currency, c.totalCents, c.roundingCents], ["CAD", 340, 1]);
  await db.close();
});

test("0224 runs twice with no row changed, and every table that points at a venue is one the archive knows", async () => {
  const db = await seeded();
  await paidCola(db);
  const before = await hallState(db);
  const money = await moneyRows(db);
  await db.exec(ARCHIVE_SCRIPT);
  await db.exec(ARCHIVE_SCRIPT);
  assert.deepEqual(await hallState(db), before);
  assert.equal(await moneyRows(db), money);
  assert.equal(await ownerDeletes(db, ANN, HALL), 0, "the archive still works after a rerun");
  assert.equal((await hallState(db)).archived, true);

  // Archived: what a delete takes. Kept: the money records and what they stand on. A new table pointing at
  // venue.venues has to be put in one list or the other (and, if archived, into venue.archive_instead_of_delete).
  const { rows } = await db.query<{ t: string }>(
    `select distinct c.conrelid::regclass::text as t from pg_catalog.pg_constraint c
      where c.contype = 'f' and c.confrelid = 'venue.venues'::regclass order by 1`,
  );
  const archived = ["event_venues", "membership_plans", "rated_matches", "venue.invites", "venue.staff", "venue_profiles"];
  const kept = ["venue.ledger_entries", "venue.menu_items", "venue.order_lines", "venue.payments", "venue.rates", "venue.sessions", "venue.tables"];
  assert.deepEqual(
    rows.map((r) => r.t.replace(/^public\./, "")),
    [...archived, ...kept].sort(),
  );
  // venue.empty_tab_closes has no key of its own to venue.venues: it points at its tab, which is kept.
  await db.close();
});

test("the new functions are their owner's alone", async () => {
  const db = await seeded();
  for (const role of ["anon", "authenticated", "runout_server"]) {
    for (const f of ["venue.has_money_records(uuid)", "venue.archive_instead_of_delete()", "venue.keep_archived_venue()", "venue.refuse_archived()", "venue.keep_an_owner()"]) {
      assert.equal(await one(db, "select has_function_privilege($1, $2, 'execute') as r", [role, f]), false, `${role} can't run ${f}`);
    }
  }
  for (const f of ["public.server_rankings_venue(uuid)", "public.server_memberships_venue(uuid)"]) {
    assert.equal(await one(db, "select has_function_privilege('runout_server', $1, 'execute') as r", [f]), true, `runout_server still runs ${f}`);
    assert.equal(await one(db, "select has_function_privilege('authenticated', $1, 'execute') as r", [f]), false);
  }
  await db.close();
});
