// POS4, 0223_venue_ledger.sql: the ledger and the cash checkout's server path
// in the database. Written test-first by the Team C Tester; the contract is
// packages/api/src/venue-pos-contract.ts. What is checked here:
//   - the shape: 0223's functions exist, run as their owner with a fixed
//     search_path, and only runout_server may run them; venue.payments and
//     venue.ledger_entries exist with the contract's columns, row level
//     security on, and nobody but their owner can touch them (runout_server
//     still has nothing in the venue schema: 0017, Sunny's box 8);
//   - adds only: running 0223 (twice) on a database with tabs, table time and
//     lines changes no row and nothing that was there, 0221's and 0222's
//     functions included;
//   - each function checks the caller's venue role itself (42501), and any
//     staff role may take cash;
//   - #56's tests on the server path: the entries add up to the payment; a
//     second checkout of one tab is refused; venue isolation; a 02:30 payment
//     lands on the previous business day (venue.business_day_of, the same as
//     @runout/domain/venue's businessDayOf);
//   - the amounts are checked again here (items are the lines on the tab, tax
//     is taxCents of the subtotal at the venue's rate, the total is their sum);
//   - a paid tab is closed for good, and the ledger is append only, for the
//     table's owner too; a payment that went through can't change;
//   - one open payment per tab and the key unique per venue, as backstops;
//   - the currency on every row is the venue's;
//   - migration numbering: 0223 follows 0222 in the point-of-sale block.
// The routes on top are in packages/api/tests/venue-pos-*.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { businessDayOf, taxCents } from "@runout/domain/venue";
import { TAB_CLOSED } from "@runout/domain/venue-menu";
import { IDEMPOTENCY_KEY_USED, LEDGER_APPEND_ONLY, PAYMENT_LOCKED, TAB_PAID } from "@runout/domain/venue-pos";
import { freshDatabase, MIGRATION, migrationOrder } from "../src/local.ts";

const LEDGER_SCRIPT = readFileSync(new URL("../supabase/migrations/0223_venue_ledger.sql", import.meta.url), "utf8");

/** 0223's functions, with their arguments: the only checkout functions runout_server may run. */
const LEDGER_FUNCTIONS: Record<string, string> = {
  "public.server_checkout_begin": "p_venue uuid, p_user uuid, p_tab uuid",
  "public.server_checkout_cash":
    "p_venue uuid, p_user uuid, p_tab uuid, p_key text, p_tip_cents integer, p_table_cents integer, p_items_cents integer, p_tax_cents integer, p_total_cents integer",
  "public.server_payment_by_key": "p_venue uuid, p_user uuid, p_key text",
  "public.server_payment_receipt": "p_venue uuid, p_user uuid, p_payment uuid",
};
const NAMES = Object.keys(LEDGER_FUNCTIONS).sort();
const IS_LEDGER = (f: string) => NAMES.includes(f) || f === "venue.business_day_of";

/** The contract's columns (more may be added, none taken away or renamed). */
const COLUMNS: Record<string, string[]> = {
  payments: [
    "amount_cents",
    "created_at",
    "created_by",
    "currency",
    "id",
    "idempotency_key",
    "method",
    "status",
    "stripe_payment_intent_id",
    "succeeded_at",
    "tab_id",
    "tax_rate_bp",
    "venue_id",
  ],
  ledger_entries: ["amount_cents", "business_day", "created_at", "currency", "id", "kind", "payment_id", "tab_id", "venue_id"],
};
/** The venue tables that were there before 0223. */
const OLD_TABLES = ["venues", "staff", "invites", "tables", "rates", "sessions", "menu_items", "order_lines", "order_line_changes"];

const ANN = "00000000-0000-4000-8000-00000000000a"; // owner
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff
const DEE = "00000000-0000-4000-8000-00000000000d"; // manager
const EVE = "00000000-0000-4000-8000-00000000000e"; // owns Elsewhere, on no staff at the hall
const HALL = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002"; // Elsewhere: USD, no tax
const T1 = "11000000-0000-4000-8000-000000000001";
const T2 = "11000000-0000-4000-8000-000000000002";
const R1 = "12000000-0000-4000-8000-000000000001";
const BEER = "13000000-0000-4000-8000-000000000001"; // $7.50
const COLA = "13000000-0000-4000-8000-000000000002"; // $3.00
const THEIRS = "13000000-0000-4000-8000-000000000009"; // Elsewhere's, $2.50 USD
const TAB_A = "14000000-0000-4000-8000-00000000000a";
const TAB_B = "14000000-0000-4000-8000-00000000000b";
const TAB_C = "14000000-0000-4000-8000-00000000000c";
const TAB_THEIRS = "14000000-0000-4000-8000-000000000009";
const MISSING = "00000000-0000-4000-8000-000000000999";

/** Shy Lounge: CAD, 13% tax, cutoff 03:00 Toronto. Elsewhere: USD, no tax. Three open tabs at the hall, one at Elsewhere. */
const SEED = `
  insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${DEE}'), ('${EVE}');
  insert into venue.venues (id, name, timezone, currency, tax_rate_bp, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', 'CAD', 1300, '{5}', 20, 2),
    ('${OTHER}', 'Elsewhere', 'America/New_York', 'USD', 0, '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values
    ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${CAL}', 'staff'), ('${HALL}', '${DEE}', 'manager'), ('${OTHER}', '${EVE}', 'owner');
  insert into venue.tables (id, venue_id, number) values ('${T1}', '${HALL}', 1), ('${T2}', '${HALL}', 2);
  insert into venue.rates (id, venue_id, label, hourly_cents, peak_hourly_cents) values ('${R1}', '${HALL}', 'Standard', 1200, 1800);
  -- 0006's insert trigger checks the opener's role by auth.uid(): open each venue's tabs as its owner.
  select set_config('request.jwt.claim.sub', '${ANN}', false);
  insert into venue.sessions (id, venue_id, label) values
    ('${TAB_A}', '${HALL}', 'Sam'), ('${TAB_B}', '${HALL}', 'Lee'), ('${TAB_C}', '${HALL}', 'Kim');
  select set_config('request.jwt.claim.sub', '${EVE}', false);
  insert into venue.sessions (id, venue_id, label) values ('${TAB_THEIRS}', '${OTHER}', 'Theirs');
  select set_config('request.jwt.claim.sub', '', false);
`;
/** Two beers on tab A (two lines, so tax rounded once is 195 and per line would be 196), a cola on tabs B and C, Elsewhere's one item on theirs. */
const MENU_SEED = `
  insert into venue.menu_items (id, venue_id, name, price_cents) values
    ('${BEER}', '${HALL}', 'Beer', 750), ('${COLA}', '${HALL}', 'Cola', 300), ('${THEIRS}', '${OTHER}', 'Their cola', 250);
  insert into venue.order_lines (venue_id, tab_id, menu_item_id, name, unit_price_cents, currency, quantity) values
    ('${HALL}', '${TAB_A}', '${BEER}', 'Beer', 750, 'CAD', 1),
    ('${HALL}', '${TAB_A}', '${BEER}', 'Beer', 750, 'CAD', 1),
    ('${HALL}', '${TAB_B}', '${COLA}', 'Cola', 300, 'CAD', 1),
    ('${HALL}', '${TAB_C}', '${COLA}', 'Cola', 300, 'CAD', 1),
    ('${OTHER}', '${TAB_THEIRS}', '${THEIRS}', 'Their cola', 250, 'USD', 1);
`;

async function ledgerDatabase() {
  const db = await freshDatabase();
  await db.exec(SEED + MENU_SEED);
  return db;
}

/** Runs `sql` as the server's login, in its own transaction, the way the deployed server reaches the database. */
const server = (db: PGlite, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    return (await tx.query<{ r: Record<string, unknown> | null }>(sql, params)).rows;
  });

/** Runs `sql` as a signed-in user through the app's role (the old path), in its own transaction. */
const legacy = (db: PGlite, user: string, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await tx.query("set local role authenticated");
    return (await tx.query<{ r: unknown }>(sql, params)).rows;
  });

const rejectsWith = (run: () => Promise<unknown>, code: string, what: string) =>
  assert.rejects(run, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `${what}: ${e.message}`);
    return true;
  });

const rejectsSaying = (run: () => Promise<unknown>, message: string, what: string) =>
  assert.rejects(run, (e: { code?: string; message?: string }) => {
    assert.equal(e.message, message, what);
    return true;
  });

/** Refused by a rule, not by a stub that isn't built (0A000). */
const refusedByRule = (run: () => Promise<unknown>, what: string) =>
  assert.rejects(run, (e: { code?: string; message?: string }) => {
    assert.notEqual(e.code, "0A000", `${what}: ${e.message}`);
    return true;
  });

async function executable(db: PGlite, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select distinct n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'venue') and has_function_privilege($1, p.oid, 'execute') order by 1`,
    [role],
  );
  return rows.map((r) => r.name);
}

/** Every row of the given venue tables, in a fixed order, as text. */
async function rowsOf(db: PGlite, tables: string[]) {
  const out: Record<string, string> = {};
  for (const t of tables) {
    const { rows } = await db.query<{ j: string }>(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]')::text as j from venue.${t} x`);
    out[t] = rows[0].j;
  }
  return out;
}
const ledgerRows = (db: PGlite) => rowsOf(db, Object.keys(COLUMNS));

/** What was there before 0223: the old tables' columns, triggers, policies, indexes and grants, and every function's body and grants. */
async function oldCatalogue(db: PGlite) {
  const q = async (sql: string) => (await db.query<{ x: string }>(sql)).rows.map((r) => r.x);
  const old = `(${OLD_TABLES.map((t) => `'${t}'`).join(", ")})`;
  return {
    columns: await q(`select table_name || '.' || column_name || ':' || data_type || ':' || coalesce(column_default, '') as x
                        from information_schema.columns where table_schema = 'venue' and table_name in ${old} order by 1`),
    triggers: await q(`select c.relname || '.' || t.tgname || ':' || t.tgenabled::text as x from pg_trigger t join pg_class c on c.oid = t.tgrelid
                         join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'venue' and c.relname in ${old} and not t.tgisinternal order by 1`),
    policies: await q(`select tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ',') || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') as x
                         from pg_policies where schemaname = 'venue' and tablename in ${old} order by 1`),
    indexes: await q(`select indexdef as x from pg_indexes where schemaname = 'venue' and tablename in ${old} order by 1`),
    tableGrants: await q(`select grantee || ':' || table_name || ':' || privilege_type as x from information_schema.role_table_grants
                            where table_schema = 'venue' and table_name in ${old} order by 1`),
    functions: await q(`select p.oid::regprocedure::text || ':' || md5(p.prosrc) || ':' || coalesce(array_to_string(p.proacl, ','), '') as x
                          from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('venue', 'public') order by 1`),
  };
}

const CASH = "select public.server_checkout_cash($1, $2, $3, $4, $5, $6, $7, $8, $9) as r";
const BEGIN = "select public.server_checkout_begin($1, $2, $3) as r";
/** Tab A's amounts: no table time, two beers, 13% on $15.00 rounded once. */
const A = { table: 0, items: 1500, tax: 195, tip: 0, total: 1695 };
/** begin then cash for `tab`, in one transaction as the store runs them. */
const payCash = (db: PGlite, user: string, tab: string, key: string, a = A, venue = HALL) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query(BEGIN, [venue, user, tab]);
    return (await tx.query<{ r: Record<string, unknown> }>(CASH, [venue, user, tab, key, a.tip, a.table, a.items, a.tax, a.total])).rows[0].r;
  });

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

test("0223's functions exist with their arguments, run as their owner with search_path '', also after running everything again", async () => {
  const db = await freshDatabase();
  for (let run = 0; run < 3; run++) {
    const { rows } = await db.query<{ name: string; args: string; definer: boolean; config: string[] | null }>(
      `select n.nspname || '.' || p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as definer, p.proconfig as config
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (p.proname like 'server\\_checkout\\_%' or p.proname like 'server\\_payment\\_%') order by 1`,
    );
    assert.deepEqual(rows.map((r) => r.name), NAMES, `run ${run + 1}: exactly 0223's functions, one of each`);
    for (const r of rows) {
      assert.equal(r.args, LEDGER_FUNCTIONS[r.name], `${r.name}'s arguments`);
      assert.equal(r.definer, true, `${r.name} is security definer`);
      assert.deepEqual(r.config, ['search_path=""'], `${r.name} fixes its search_path`);
    }
    const helper = await db.query<{ args: string }>(
      "select pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'venue' and p.proname = 'business_day_of'",
    );
    assert.deepEqual(helper.rows, [{ args: "p_at timestamp with time zone, p_timezone text, p_cutoff_hour integer" }], "one venue.business_day_of");
    await db.exec(run === 0 ? MIGRATION : LEDGER_SCRIPT);
  }
  await db.close();
});

test("venue.payments and venue.ledger_entries have the contract's columns, row level security on and no policy, also after running 0223 again", async () => {
  const db = await freshDatabase();
  for (const run of [1, 2]) {
    for (const [table, wanted] of Object.entries(COLUMNS)) {
      const { rows } = await db.query<{ c: string }>(
        "select column_name as c from information_schema.columns where table_schema = 'venue' and table_name = $1 order by 1",
        [table],
      );
      const have = rows.map((r) => r.c);
      for (const c of wanted) assert.ok(have.includes(c), `run ${run}: venue.${table}.${c} (has ${have.join(", ")})`);
      const rls = await db.query<{ on: boolean }>("select relrowsecurity as on from pg_class where oid = to_regclass($1)", [`venue.${table}`]);
      assert.equal(rls.rows[0]?.on, true, `run ${run}: venue.${table} has row level security on`);
      const policies = await db.query("select 1 from pg_policies where schemaname = 'venue' and tablename = $1", [table]);
      assert.equal(policies.rows.length, 0, `run ${run}: venue.${table} has no policy: only the functions reach it`);
    }
    await db.exec(LEDGER_SCRIPT);
  }
  await db.close();
});

test("only runout_server may run 0223's functions; nobody but the owner runs business_day_of or can touch the new tables", async () => {
  const db = await freshDatabase();
  for (const run of [1, 2]) {
    assert.deepEqual((await executable(db, "runout_server")).filter(IS_LEDGER), NAMES, `run ${run}: runout_server runs every one, not the helper`);
    for (const role of ["anon", "authenticated", "public"]) {
      assert.deepEqual((await executable(db, role)).filter(IS_LEDGER), [], `run ${run}: ${role} runs none`);
    }
    for (const role of ["anon", "authenticated", "runout_server"]) {
      for (const table of Object.keys(COLUMNS)) {
        const { rows } = await db.query<{ any: boolean | null }>(
          `select case when to_regclass($2) is null then null else
                  has_table_privilege($1, to_regclass($2), 'select, insert, update, delete, truncate, references, trigger')
                  or has_any_column_privilege($1, to_regclass($2), 'select, insert, update, references') end as any`,
          [role, `venue.${table}`],
        );
        assert.equal(rows[0].any, false, `run ${run}: venue.${table} exists and ${role} has nothing on it`);
      }
    }
    const { rows } = await db.query<{ usage: boolean; any: boolean }>(
      `select has_schema_privilege('runout_server', 'venue', 'usage') as usage,
              exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'venue'
                       and (has_table_privilege('runout_server', c.oid, 'select, insert, update, delete')
                            or has_any_column_privilege('runout_server', c.oid, 'select, insert, update'))) as any`,
    );
    assert.deepEqual(rows[0], { usage: false, any: false }, `run ${run}: box 8 still holds`);
    await db.exec(LEDGER_SCRIPT);
  }
  await db.exec("set role authenticated");
  await assert.rejects(() => db.query("select public.server_payment_receipt($1, $2, $3)", [HALL, ANN, MISSING]), /permission denied/);
  await assert.rejects(() => db.query("select * from venue.ledger_entries"), /permission denied|does not exist/);
  await db.exec("reset role");
  await db.close();
});

test("on Supabase, service_role can't run them either (taken back by name)", async () => {
  const db = await freshDatabase("create role service_role nologin; alter default privileges in schema public grant all on functions to service_role;");
  assert.deepEqual((await executable(db, "service_role")).filter(IS_LEDGER), []);
  await db.close();
});

// ---------------------------------------------------------------------------
// Adds only
// ---------------------------------------------------------------------------

test("0223 adds only: run twice on a venue with table time, tabs and lines, no row and nothing that was there changes", async () => {
  const db = await freshDatabase("", MIGRATION.replace(LEDGER_SCRIPT, ""));
  await db.exec(SEED + MENU_SEED);
  await legacy(db, CAL, "select venue.start_session($1, $2, 'Sam', $3) as r", [T1, R1, TAB_A]);
  await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Lee', null)", [HALL, DEE, T2, R1]);
  await server(db, "select public.server_tab_line_add($1, $2, $3, $4, 1)", [HALL, CAL, TAB_C, COLA]);
  const rows = await rowsOf(db, OLD_TABLES);
  const catalogue = await oldCatalogue(db);
  const oldPath = await executable(db, "authenticated");

  await db.exec(LEDGER_SCRIPT);
  await db.exec(LEDGER_SCRIPT);
  assert.deepEqual(await rowsOf(db, OLD_TABLES), rows, "no venue row changed");
  const after = await oldCatalogue(db);
  assert.deepEqual({ ...after, functions: [] }, { ...catalogue, functions: [] }, "no column, trigger, policy, index or grant of the old tables changed");
  for (const f of catalogue.functions) assert.ok(after.functions.includes(f), `function kept as it was (0223 replaces nothing, 0221's and 0222's included): ${f}`);
  assert.deepEqual(await executable(db, "authenticated"), oldPath, "the app's role runs exactly what it ran before");
  for (const table of Object.keys(COLUMNS)) {
    assert.deepEqual((await db.query(`select count(*)::int as n from venue.${table}`)).rows, [{ n: 0 }], `venue.${table} starts empty`);
  }
  await db.close();
});

test("0223 is one DO block with no transaction control of its own, and writes, drops or alters nothing that was there", () => {
  const code = LEDGER_SCRIPT.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
  assert.match(code.trim(), /^do \$migration\$[\s\S]*\$migration\$;$/, "everything in one DO block");
  assert.doesNotMatch(code, /^\s*(begin|commit|rollback|start transaction)\s*;/im);
  const outsideBodies = code.replace(/\$fn\$[\s\S]*?\$fn\$/g, "");
  assert.doesNotMatch(outsideBodies, /\b(drop\s+table|drop\s+column|truncate|delete\s+from|update\s+(venue|public)\.|insert\s+into)\b/i, "adds only");
  assert.doesNotMatch(outsideBodies, new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(only\\s+)?venue\\.(${OLD_TABLES.join("|")})\\b`, "i"), "no table that was there is altered");
  assert.doesNotMatch(outsideBodies, /create\s+or\s+replace\s+function\s+(venue|public)\.server_(floor|menu|tab_line)/i, "no 0221 or 0222 function is replaced");
});

// ---------------------------------------------------------------------------
// Each function checks the caller's role itself
// ---------------------------------------------------------------------------

const calls = (user: string | null): [string, string, unknown[]][] => [
  ["public.server_checkout_begin", BEGIN, [HALL, user, TAB_A]],
  ["public.server_checkout_cash", CASH, [HALL, user, TAB_A, "role-check-1", 0, 0, 1500, 195, 1695]],
  ["public.server_payment_by_key", "select public.server_payment_by_key($1, $2, $3) as r", [HALL, user, "role-check-1"]],
  ["public.server_payment_receipt", "select public.server_payment_receipt($1, $2, $3) as r", [HALL, user, MISSING]],
];

test("every 0223 function refuses (42501) a user with no role at the venue, and a missing user, before reading or writing anything", async () => {
  const db = await ledgerDatabase();
  const before = await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]);
  for (const user of [EVE, null]) {
    for (const [name, sql, params] of calls(user)) await rejectsWith(() => server(db, sql, params), "42501", `${name} for ${user ?? "no user"}`);
  }
  assert.deepEqual(await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]), before);
  await db.close();
});

test("any staff role takes cash: staff, manager and owner each close a tab", async () => {
  const db = await ledgerDatabase();
  for (const [user, tab, key, a] of [
    [CAL, TAB_A, "staff-pays-1", A],
    [DEE, TAB_B, "manager-pays-1", { table: 0, items: 300, tax: 39, tip: 0, total: 339 }],
    [ANN, TAB_C, "owner-pays-1", { table: 0, items: 300, tax: 39, tip: 0, total: 339 }],
  ] as const) {
    const r = await payCash(db, user, tab, key, a);
    assert.match(String(r.paymentId), /^[0-9a-f-]{36}$/, `${user}'s payment`);
  }
  assert.deepEqual((await db.query("select count(*)::int as n from venue.payments where status = 'succeeded' and method = 'cash'")).rows, [{ n: 3 }]);
  await db.close();
});

// ---------------------------------------------------------------------------
// #56 on the server path
// ---------------------------------------------------------------------------

test("a cash payment: one succeeded payment, ledger rows per kind adding up to it, all in the venue's currency, the tab closed", async () => {
  const db = await ledgerDatabase();
  await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Sam', $5)", [HALL, CAL, T1, R1, TAB_A]);
  // begin ends the running table time; it started in this same second, so it bills nothing and the amounts stay A's.
  const r = await payCash(db, CAL, TAB_A, "checkout-a-1");
  const [p] = (
    await db.query<Record<string, unknown>>(
      "select id::text, venue_id::text as venue, tab_id::text as tab, method, status, amount_cents, currency, tax_rate_bp, idempotency_key, created_by::text as by, succeeded_at is not null as done from venue.payments",
    )
  ).rows;
  assert.deepEqual(p, { id: r.paymentId, venue: HALL, tab: TAB_A, method: "cash", status: "succeeded", amount_cents: 1695, currency: "CAD", tax_rate_bp: 1300, idempotency_key: "checkout-a-1", by: CAL, done: true });
  const entries = (await db.query<{ kind: string; amount_cents: number; currency: string; tab: string }>(
    "select kind, amount_cents, currency, tab_id::text as tab from venue.ledger_entries where payment_id = $1 order by array_position(array['table_time','item','tax','tip'], kind)",
    [r.paymentId],
  )).rows;
  assert.deepEqual(entries.map((e) => [e.kind, e.amount_cents]), [["item", 1500], ["tax", 195]], "no zero rows: no table time billed, no tip");
  assert.equal(entries.reduce((s, e) => s + e.amount_cents, 0), 1695, "the entries add up to the payment");
  assert.ok(entries.every((e) => e.currency === "CAD" && e.tab === TAB_A), "venue's currency and the tab on every row");
  const tab = (await db.query<{ closed: boolean; running: number }>(
    "select (select ended_at is not null from venue.sessions where id = $1) as closed, (select count(*)::int from venue.sessions where tab_id = $1 and ended_at is null) as running",
    [TAB_A],
  )).rows[0];
  assert.deepEqual(tab, { closed: true, running: 0 }, "the tab is closed and no clock runs on it");
  await db.close();
});

test("a second checkout of one tab is refused (TAB_PAID) and writes nothing; a tab the old path closed unpaid is TAB_CLOSED", async () => {
  const db = await ledgerDatabase();
  await payCash(db, CAL, TAB_A, "checkout-a-1");
  const before = await ledgerRows(db);
  await rejectsSaying(() => payCash(db, DEE, TAB_A, "checkout-a-2"), TAB_PAID, "a new key on a paid tab");
  assert.deepEqual(await ledgerRows(db), before);
  await legacy(db, CAL, "update venue.sessions set ended_at = now() where id = $1::uuid", [TAB_B]);
  await rejectsSaying(() => payCash(db, CAL, TAB_B, "checkout-b-1", { table: 0, items: 300, tax: 39, tip: 0, total: 339 }), TAB_CLOSED, "closed with no payment");
  assert.deepEqual(await ledgerRows(db), before);
  await db.close();
});

test("venue isolation: another venue's tab is not found (P0002), its payments and keys aren't seen, and its rows carry its own currency", async () => {
  const db = await ledgerDatabase();
  const ours = await payCash(db, CAL, TAB_A, "shared-key-1");
  await rejectsSaying(() => server(db, BEGIN, [OTHER, EVE, TAB_A]), "No such tab at this venue.", "our tab through Elsewhere");
  await rejectsSaying(() => server(db, CASH, [OTHER, EVE, TAB_B, "x-venue-key", 0, 0, 300, 0, 300]), "No such tab at this venue.", "our open tab through Elsewhere");
  await rejectsSaying(() => server(db, BEGIN, [HALL, CAL, TAB_THEIRS]), "No such tab at this venue.", "their tab through ours");
  assert.deepEqual(await server(db, "select public.server_payment_receipt($1, $2, $3) as r", [OTHER, EVE, ours.paymentId]), [{ r: null }], "our receipt isn't theirs");
  assert.deepEqual(await server(db, "select public.server_payment_by_key($1, $2, $3) as r", [OTHER, EVE, "shared-key-1"]), [{ r: null }], "our key isn't theirs");
  // A key is unique per venue: Elsewhere may use the same one.
  const theirs = await payCash(db, EVE, TAB_THEIRS, "shared-key-1", { table: 0, items: 250, tax: 0, tip: 0, total: 250 }, OTHER);
  assert.notEqual(theirs.paymentId, ours.paymentId);
  const currencies = (await db.query<{ venue: string; c: string }>(
    `select venue_id::text as venue, string_agg(distinct currency, ',') as c from (
       select venue_id, currency from venue.payments union all select venue_id, currency from venue.ledger_entries) x group by venue_id order by 1`,
  )).rows;
  assert.deepEqual(currencies, [{ venue: HALL, c: "CAD" }, { venue: OTHER, c: "USD" }], "every row in its venue's currency");
  await db.close();
});

test("a table time's id, a missing id: not a tab (P0002)", async () => {
  const db = await ledgerDatabase();
  const [started] = await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Sam', null) as r", [HALL, CAL, T1, R1]);
  const tableTime = String((started.r as { tableTimeId: string }).tableTimeId);
  for (const id of [tableTime, MISSING]) {
    await rejectsWith(() => server(db, BEGIN, [HALL, CAL, id]), "P0002", `begin ${id}`);
    await rejectsWith(() => server(db, CASH, [HALL, CAL, id, "not-a-tab-1", 0, 0, 0, 0, 0]), "P0002", `cash ${id}`);
  }
  assert.deepEqual((await db.query("select count(*)::int as n from venue.payments")).rows, [{ n: 0 }]);
  await db.close();
});

// ---------------------------------------------------------------------------
// The business day
// ---------------------------------------------------------------------------

test("venue.business_day_of is @runout/domain/venue's businessDayOf: 02:30 lands on the night before, across clock changes and cutoffs", async () => {
  const db = await freshDatabase();
  const day = async (iso: string, tz: string, cutoff: number) =>
    String((await db.query<{ d: string }>("select venue.business_day_of($1::timestamptz, $2, $3)::text as d", [iso, tz, cutoff])).rows[0].d);
  assert.equal(await day("2026-12-12T02:30:00-05:00", "America/Toronto", 3), "2026-12-11", "Saturday 02:30 is Friday's");
  assert.equal(await day("2026-12-12T03:00:00-05:00", "America/Toronto", 3), "2026-12-12", "03:00 starts Saturday");
  const instants = [
    "2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z", "2026-03-08T08:30:00Z", // spring forward, Toronto
    "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z", "2026-11-01T08:30:00Z", // fall back
    "2026-12-31T04:59:59Z", "2027-01-01T07:59:59Z", "2027-01-01T08:00:00Z", "2026-06-15T12:00:00Z",
  ];
  for (const iso of instants) {
    for (const tz of ["America/Toronto", "America/Vancouver", "UTC"]) {
      for (const cutoff of [0, 3, 5, 23]) {
        assert.equal(await day(iso, tz, cutoff), businessDayOf(Date.parse(iso), tz, cutoff), `${iso} ${tz} cutoff ${cutoff}`);
      }
    }
  }
  await db.close();
});

test("every ledger row stores the business day of its payment on the venue's clock and cutoff; changing the cutoff later moves nothing", async () => {
  const db = await ledgerDatabase();
  await db.exec(`update venue.venues set day_cutoff_hour = 5 where id = '${HALL}'`);
  const r = await payCash(db, CAL, TAB_A, "checkout-a-1");
  const rows = (await db.query<{ day: string; ms: number }>(
    "select business_day::text as day, (select floor(extract(epoch from succeeded_at) * 1000)::float8 from venue.payments where id = $1) as ms from venue.ledger_entries where payment_id = $1",
    [r.paymentId],
  )).rows;
  assert.ok(rows.length > 0);
  const paidMs = Number(rows[0].ms);
  for (const row of rows) assert.equal(row.day, businessDayOf(paidMs, "America/Toronto", 5), "businessDayOf at the payment's time, cutoff 05:00");
  const before = await ledgerRows(db);
  await db.exec(`update venue.venues set day_cutoff_hour = 3, timezone = 'America/Vancouver' where id = '${HALL}'`);
  assert.deepEqual(await ledgerRows(db), before, "stored, not worked out again");
  await db.close();
});

// ---------------------------------------------------------------------------
// The amounts are checked again in the database
// ---------------------------------------------------------------------------

test("server_checkout_cash refuses amounts that don't add up, and writes nothing: items, tax, total, a negative tip or table time", async () => {
  const db = await ledgerDatabase();
  const before = await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]);
  for (const [what, a] of [
    ["items not the lines on the tab", { ...A, items: 1499, total: 1694 }],
    ["tax per line, not once (196)", { ...A, tax: 196, total: 1696 }],
    ["tax off a cent", { ...A, tax: 194, total: 1694 }],
    ["total not the sum", { ...A, total: 1696 }],
    ["a negative tip", { ...A, tip: -100, total: 1595 }],
    ["negative table time", { ...A, table: -100, total: 1595 }],
  ] as const) {
    await refusedByRule(() => payCash(db, CAL, TAB_A, `bad-${what.length}-amounts`, a), what);
  }
  assert.deepEqual(await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]), before, "nothing written, the tab still open");
  // Tax is taxCents of the subtotal at the venue's rate, with the table time in it.
  const a = { table: 2100, items: 1500, tax: taxCents(3600, 1300), tip: 0, total: 3600 + taxCents(3600, 1300) };
  assert.equal(a.tax, 468);
  await payCash(db, CAL, TAB_A, "good-amounts-1", a);
  await db.close();
});

test("server_checkout_cash refuses a tab with table time still running (begin comes first), and writes nothing", async () => {
  const db = await ledgerDatabase();
  await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Sam', $5)", [HALL, CAL, T1, R1, TAB_A]);
  const before = await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]);
  await refusedByRule(() => server(db, CASH, [HALL, CAL, TAB_A, "no-begin-1", 0, 0, 1500, 195, 1695]), "cash with the clock running");
  assert.deepEqual(await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]), before);
  await db.close();
});

test("server_checkout_begin ends the tab's running table time at the database's clock and leaves the tab open", async () => {
  const db = await ledgerDatabase();
  await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Sam', $5)", [HALL, CAL, T1, R1, TAB_A]);
  const [r] = await server(db, BEGIN, [HALL, CAL, TAB_A]);
  assert.equal(typeof r.r, "object");
  const rows = (await db.query<{ table: boolean; ended: boolean }>(
    "select table_id is not null as table, ended_at is not null as ended from venue.sessions where id = $1 or tab_id = $1 order by table_id nulls first",
    [TAB_A],
  )).rows;
  assert.deepEqual(rows, [{ table: false, ended: false }, { table: true, ended: true }], "the tab open, its table time ended");
  assert.deepEqual((await db.query("select count(*)::int as n from venue.payments")).rows, [{ n: 0 }], "begin pays nothing");
  await db.close();
});

// ---------------------------------------------------------------------------
// The key, and one payment per tab
// ---------------------------------------------------------------------------

test("a key is used once per venue: the same key on another tab is IDEMPOTENCY_KEY_USED; server_payment_by_key finds it", async () => {
  const db = await ledgerDatabase();
  const first = await payCash(db, CAL, TAB_A, "checkout-key-1");
  const before = await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]);
  await rejectsSaying(() => payCash(db, CAL, TAB_B, "checkout-key-1", { table: 0, items: 300, tax: 39, tip: 0, total: 339 }), IDEMPOTENCY_KEY_USED, "another tab, same key");
  assert.deepEqual(await rowsOf(db, ["sessions", ...Object.keys(COLUMNS)]), before);
  const [found] = await server(db, "select public.server_payment_by_key($1, $2, $3) as r", [HALL, DEE, "checkout-key-1"]);
  assert.equal((found.r as { paymentId: string }).paymentId, first.paymentId, "found by any staff of the venue");
  assert.equal((found.r as { tabId: string }).tabId, TAB_A);
  assert.deepEqual(await server(db, "select public.server_payment_by_key($1, $2, $3) as r", [HALL, DEE, "never-used-1"]), [{ r: null }]);
  await db.close();
});

test("backstops for the table's owner: one pending or succeeded payment per tab (a cancelled one frees it), a key once per venue, the venue's currency, a known kind", async () => {
  const db = await ledgerDatabase();
  const r = await payCash(db, CAL, TAB_A, "checkout-a-1");
  const insertPayment = (tab: string, key: string, status: string, currency = "CAD", venue = HALL) =>
    db.query(
      "insert into venue.payments (venue_id, tab_id, method, status, amount_cents, currency, tax_rate_bp, idempotency_key) values ($1, $2, 'cash', $3, 100, $4, 1300, $5)",
      [venue, tab, status, currency, key],
    );
  // On an open tab: one pending payment may be written (POS5's card payments start so), a second may not.
  await insertPayment(TAB_B, "backstop-1", "pending");
  await rejectsWith(() => insertPayment(TAB_B, "backstop-2", "pending"), "23505", "a second pending payment on one tab");
  await rejectsWith(() => insertPayment(TAB_C, "checkout-a-1", "pending"), "23505", "a key already used at the venue");
  await insertPayment(TAB_C, "backstop-3", "pending");
  await db.query("update venue.payments set status = 'cancelled' where idempotency_key = 'backstop-3'");
  await insertPayment(TAB_C, "backstop-4", "pending");
  await refusedByRule(() => insertPayment(TAB_C, "backstop-5", "cancelled", "USD"), "a payment in another currency than the venue's");
  await refusedByRule(() => insertPayment(TAB_THEIRS, "backstop-6", "cancelled", "CAD", HALL), "a payment for another venue's tab");
  const entry = (kind: string, currency: string) =>
    db.query(
      "insert into venue.ledger_entries (venue_id, payment_id, tab_id, business_day, kind, amount_cents, currency) values ($1, $2, $3, current_date, $4, 1, $5)",
      [HALL, r.paymentId, TAB_A, kind, currency],
    );
  await refusedByRule(() => entry("tip", "USD"), "a ledger row in another currency");
  await refusedByRule(() => entry("bonus", "CAD"), "a kind not in LEDGER_KINDS");
  await db.close();
});

// ---------------------------------------------------------------------------
// Append only, and a paid tab closed for good
// ---------------------------------------------------------------------------

test("the ledger is append only for everyone, the table's owner included: update, delete and truncate are refused", async () => {
  const db = await ledgerDatabase();
  await payCash(db, CAL, TAB_A, "checkout-a-1");
  const before = await ledgerRows(db);
  await rejectsSaying(() => db.query("update venue.ledger_entries set amount_cents = 0"), LEDGER_APPEND_ONLY, "update");
  await rejectsSaying(() => db.query("update venue.ledger_entries set business_day = business_day - 1"), LEDGER_APPEND_ONLY, "moving a day");
  await rejectsSaying(() => db.query("delete from venue.ledger_entries"), LEDGER_APPEND_ONLY, "delete");
  await rejectsSaying(() => db.query("truncate venue.ledger_entries"), LEDGER_APPEND_ONLY, "truncate");
  assert.deepEqual(await ledgerRows(db), before);
  // A correction is a new row (POS8's refunds): an insert still works for the owner.
  await db.query(
    "insert into venue.ledger_entries (venue_id, payment_id, tab_id, business_day, kind, amount_cents, currency) select venue_id, payment_id, tab_id, business_day, 'refund', -195, currency from venue.ledger_entries where kind = 'tax'",
  );
  await db.close();
});

test("a payment that went through can't be changed or deleted (PAYMENT_LOCKED), by the table's owner either", async () => {
  const db = await ledgerDatabase();
  const r = await payCash(db, CAL, TAB_A, "checkout-a-1");
  const before = await ledgerRows(db);
  for (const [what, sql] of [
    ["amount", "update venue.payments set amount_cents = 1 where id = $1"],
    ["currency", "update venue.payments set currency = 'USD' where id = $1"],
    ["tab", `update venue.payments set tab_id = '${TAB_B}' where id = $1`],
    ["method", "update venue.payments set method = 'card' where id = $1"],
    ["key", "update venue.payments set idempotency_key = 'changed-key-1' where id = $1"],
    ["status back", "update venue.payments set status = 'pending' where id = $1"],
    ["tax rate", "update venue.payments set tax_rate_bp = 0 where id = $1"],
    ["delete", "delete from venue.payments where id = $1"],
  ] as const) {
    await rejectsSaying(() => db.query(sql, [r.paymentId]), PAYMENT_LOCKED, what);
  }
  assert.deepEqual(await ledgerRows(db), before);
  await db.close();
});

test("a paid tab can't change: no line on or off, no quantity edit, no rename, no table time on it, by the server or the old path", async () => {
  const db = await ledgerDatabase();
  const [line] = (await db.query<{ id: string }>("select id::text from venue.order_lines where tab_id = $1 limit 1", [TAB_A])).rows;
  await payCash(db, CAL, TAB_A, "checkout-a-1");
  const before = await rowsOf(db, ["sessions", "order_lines", "order_line_changes", ...Object.keys(COLUMNS)]);
  await rejectsSaying(() => server(db, "select public.server_tab_line_add($1, $2, $3, $4, 1)", [HALL, CAL, TAB_A, COLA]), TAB_CLOSED, "add");
  await rejectsSaying(() => server(db, "select public.server_tab_line_remove($1, $2, $3, $4, 'Spilled')", [HALL, CAL, TAB_A, line.id]), TAB_CLOSED, "void");
  await rejectsSaying(() => server(db, "select public.server_tab_line_change($1, $2, $3, $4, 3)", [HALL, CAL, TAB_A, line.id]), TAB_CLOSED, "edit");
  await rejectsSaying(() => server(db, "select public.server_floor_tab_rename($1, $2, $3, 'New name')", [HALL, CAL, TAB_A]), "This tab is already closed.", "rename");
  await refusedByRule(() => server(db, "select public.server_floor_start($1, $2, $3, $4, null, $5)", [HALL, CAL, T2, R1, TAB_A]), "table time on it");
  await refusedByRule(() => legacy(db, CAL, "select venue.start_session($1, $2, 'Sam', $3) as r", [T2, R1, TAB_A]), "the old path's start on it");
  await refusedByRule(() => legacy(db, CAL, "update venue.sessions set label = 'Renamed' where id = $1::uuid", [TAB_A]), "the old path's rename");
  assert.deepEqual(await rowsOf(db, ["sessions", "order_lines", "order_line_changes", ...Object.keys(COLUMNS)]), before);
  await db.close();
});

test("server_payment_receipt answers the payment as written: its amount, the venue, and the tab's lines", async () => {
  const db = await ledgerDatabase();
  const r = await payCash(db, CAL, TAB_A, "checkout-a-1");
  const [got] = await server(db, "select public.server_payment_receipt($1, $2, $3) as r", [HALL, DEE, r.paymentId]);
  const receipt = got.r as Record<string, unknown>;
  assert.equal(receipt.paymentId, r.paymentId);
  assert.equal(receipt.tabId, TAB_A);
  assert.deepEqual(await server(db, "select public.server_payment_receipt($1, $2, $3) as r", [HALL, DEE, MISSING]), [{ r: null }]);
  // Changing a menu price or the venue's tax rate afterwards changes nothing written.
  const before = await ledgerRows(db);
  await db.exec(`update venue.menu_items set price_cents = 900 where id = '${BEER}'; update venue.venues set tax_rate_bp = 500 where id = '${HALL}'`);
  assert.deepEqual(await ledgerRows(db), before);
  const [again] = await server(db, "select public.server_payment_receipt($1, $2, $3) as r", [HALL, CAL, r.paymentId]);
  assert.deepEqual(again.r, got.r, "the same receipt after the price and tax changes");
  await db.close();
});

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

test("migration order: 0223 follows 0222 in the point-of-sale block", () => {
  const dev = ["0001_a.sql", "0002_a.sql", "0003_a.sql", "0004_a.sql", "0005_a.sql", "0006_a.sql", "0190_v.sql"];
  const pos = ["0221_venue_floor_server.sql", "0222_venue_menu.sql", "0223_venue_ledger.sql"];
  assert.deepEqual(migrationOrder([...dev, ...pos], []).slice(-3), pos);
  assert.throws(() => migrationOrder([...dev, "0221_venue_floor_server.sql", "0223_venue_ledger.sql"], []), /missing/, "0223 needs 0222");
  const menuScript = readFileSync(new URL("../supabase/migrations/0222_venue_menu.sql", import.meta.url), "utf8");
  assert.ok(MIGRATION.includes(LEDGER_SCRIPT), "0223 is in the migration script");
  assert.ok(MIGRATION.indexOf(LEDGER_SCRIPT) > MIGRATION.indexOf(menuScript), "after 0222");
});
