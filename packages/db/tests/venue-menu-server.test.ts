// POS3, 0222_venue_menu.sql: the menu and orders' server path in the
// database. Written test-first by the Team C Tester; the contract is
// packages/api/src/venue-menu-contract.ts. What is checked here:
//   - the shape: 0222's functions exist, run as their owner with a fixed
//     search_path, and only runout_server may run them; venue.menu_items and
//     venue.order_lines exist with the contract's columns, row level security
//     on, and nobody but their owner can touch them (runout_server still has
//     nothing in the venue schema: 0017, Sunny's box 8);
//   - adds only: running 0222 (twice) on a database with venues, tables,
//     rates, table time and tabs changes no row and nothing that was there;
//   - each function checks the caller's venue role itself (42501);
//   - the tables' own backstops: stock never below zero, prices and
//     quantities in range, money in the venue's currency, a line only on its
//     own venue's tab and item, nothing deleted out from under a line;
//   - the database's refusals are worded as @runout/domain/venue-menu words them;
//   - voids and quantity edits (decisions.md, Dec 23 POS3): a void needs a
//     reason and keeps who, when and why on the line; an edit moves stock and
//     writes one venue.order_line_changes row; both refused on a closed
//     (paid) tab or a voided line;
//   - migration numbering: 0222 follows 0221 in the point-of-sale block.
// The routes on top are in packages/api/tests/venue-menu-*.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { ITEM_HIDDEN, LINE_ALREADY_REMOVED, notEnoughStock, TAB_CLOSED, VOID_REASON_NEEDED } from "@runout/domain/venue-menu";
import { freshDatabase, MIGRATION, migrationOrder } from "../src/local.ts";

const MENU_SCRIPT = readFileSync(new URL("../supabase/migrations/0222_venue_menu.sql", import.meta.url), "utf8");

/** 0222's functions, with their arguments: the only menu functions runout_server may run. */
const MENU_FUNCTIONS: Record<string, string> = {
  "public.server_menu_item_add":
    "p_venue uuid, p_user uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer",
  "public.server_menu_item_change":
    "p_venue uuid, p_user uuid, p_item uuid, p_name text, p_category text, p_price_cents integer, p_available boolean, p_stock_quantity integer, p_sort_order integer",
  "public.server_menu_read": "p_venue uuid, p_user uuid",
  "public.server_tab_line_add": "p_venue uuid, p_user uuid, p_tab uuid, p_item uuid, p_quantity integer",
  "public.server_tab_line_change": "p_venue uuid, p_user uuid, p_tab uuid, p_line uuid, p_quantity integer",
  "public.server_tab_line_remove": "p_venue uuid, p_user uuid, p_tab uuid, p_line uuid, p_reason text",
  "public.server_tab_lines": "p_venue uuid, p_user uuid, p_tabs uuid[]",
};
const NAMES = Object.keys(MENU_FUNCTIONS).sort();
const IS_MENU = (f: string) => NAMES.includes(f);

/** The contract's columns (more may be added, none taken away or renamed). */
const COLUMNS: Record<string, string[]> = {
  menu_items: ["available", "category", "created_at", "currency", "id", "name", "price_cents", "sort_order", "stock_quantity", "venue_id"],
  order_lines: ["added_at", "added_by", "currency", "id", "menu_item_id", "name", "quantity", "removed_at", "removed_by", "removed_reason", "tab_id", "unit_price_cents", "venue_id"],
  // Every quantity edit (decisions.md, Dec 23 POS3): append only.
  order_line_changes: ["changed_at", "changed_by", "from_quantity", "id", "line_id", "to_quantity", "venue_id"],
};
/** The venue tables that were there before 0222. */
const OLD_TABLES = ["venues", "staff", "invites", "tables", "rates", "sessions"];

const ANN = "00000000-0000-4000-8000-00000000000a"; // owner
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff
const DEE = "00000000-0000-4000-8000-00000000000d"; // manager
const EVE = "00000000-0000-4000-8000-00000000000e"; // owns Elsewhere, on no staff at the hall
const HALL = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const T1 = "11000000-0000-4000-8000-000000000001";
const T2 = "11000000-0000-4000-8000-000000000002";
const R1 = "12000000-0000-4000-8000-000000000001";
const COLA = "13000000-0000-4000-8000-000000000001"; // $3.00, unlimited
const WINGS = "13000000-0000-4000-8000-000000000002"; // $12.99, 2 in stock
const HIDDEN = "13000000-0000-4000-8000-000000000003"; // hidden
const THEIRS = "13000000-0000-4000-8000-000000000009"; // Elsewhere's
const MISSING = "00000000-0000-4000-8000-000000000999";

const SEED = `
  insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${DEE}'), ('${EVE}');
  insert into venue.venues (id, name, timezone, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', '{5}', 20, 2), ('${OTHER}', 'Elsewhere', 'America/Toronto', '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values
    ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${CAL}', 'staff'), ('${HALL}', '${DEE}', 'manager'), ('${OTHER}', '${EVE}', 'owner');
  insert into venue.tables (id, venue_id, number) values ('${T1}', '${HALL}', 1), ('${T2}', '${HALL}', 2);
  insert into venue.rates (id, venue_id, label, hourly_cents, peak_hourly_cents) values ('${R1}', '${HALL}', 'Standard', 1200, 1800);
`;
/** Menu items as the database's owner writes them (currency left out: the venue's is filled in). */
const MENU_SEED = `
  insert into venue.menu_items (id, venue_id, name, category, price_cents, available, stock_quantity, sort_order) values
    ('${COLA}', '${HALL}', 'Cola', 'Drinks', 300, true, null, 0),
    ('${WINGS}', '${HALL}', 'Wings', 'Food', 1299, true, 2, 1),
    ('${HIDDEN}', '${HALL}', 'Old special', 'Food', 500, false, null, 2),
    ('${THEIRS}', '${OTHER}', 'Their cola', 'Drinks', 250, true, null, 0);
`;

async function menuDatabase() {
  const db = await freshDatabase();
  await db.exec(SEED + MENU_SEED);
  return db;
}

/** Runs `sql` as the server's login, in its own transaction, the way the deployed server reaches the database. */
const server = (db: PGlite, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    return (await tx.query<{ r: unknown }>(sql, params)).rows;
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

const refusedAny = (run: () => Promise<unknown>, what: string) => assert.rejects(run, /./, what);

const rejectsSaying = (run: () => Promise<unknown>, message: string, what: string) =>
  assert.rejects(run, (e: { code?: string; message?: string }) => {
    assert.equal(e.message, message, what);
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

/** Every row of the venue tables that were there before 0222, in a fixed order, as text. */
async function oldRows(db: PGlite) {
  const out: Record<string, string> = {};
  for (const t of OLD_TABLES) {
    const { rows } = await db.query<{ j: string }>(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]')::text as j from venue.${t} x`);
    out[t] = rows[0].j;
  }
  return out;
}

/** What was there before 0222: the old tables' columns, triggers, policies, indexes and grants, and every function's body and grants. */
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

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

test("0222's functions exist with their arguments, run as their owner with search_path '', also after running everything again", async () => {
  const db = await freshDatabase();
  for (let run = 0; run < 3; run++) {
    const { rows } = await db.query<{ name: string; args: string; definer: boolean; config: string[] | null }>(
      `select n.nspname || '.' || p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as definer, p.proconfig as config
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (p.proname like 'server\\_menu\\_%' or p.proname like 'server\\_tab\\_line%') order by 1`,
    );
    assert.deepEqual(rows.map((r) => r.name), NAMES, `run ${run + 1}: exactly 0222's functions, one of each`);
    for (const r of rows) {
      assert.equal(r.args, MENU_FUNCTIONS[r.name], `${r.name}'s arguments`);
      assert.equal(r.definer, true, `${r.name} is security definer`);
      assert.deepEqual(r.config, ['search_path=""'], `${r.name} fixes its search_path`);
    }
    await db.exec(run === 0 ? MIGRATION : MENU_SCRIPT);
  }
  await db.close();
});

test("venue.menu_items and venue.order_lines have the contract's columns, row level security on and no policy, also after running 0222 again", async () => {
  const db = await freshDatabase();
  for (const run of [1, 2]) {
    for (const [table, wanted] of Object.entries(COLUMNS)) {
      const { rows } = await db.query<{ c: string }>(
        "select column_name as c from information_schema.columns where table_schema = 'venue' and table_name = $1 order by 1",
        [table],
      );
      const have = rows.map((r) => r.c);
      for (const c of wanted) assert.ok(have.includes(c), `run ${run}: venue.${table}.${c} (has ${have.join(", ")})`);
      const rls = await db.query<{ on: boolean }>("select relrowsecurity as on from pg_class where oid = $1::regclass", [`venue.${table}`]);
      assert.equal(rls.rows[0]?.on, true, `run ${run}: venue.${table} has row level security on`);
      const policies = await db.query("select 1 from pg_policies where schemaname = 'venue' and tablename = $1", [table]);
      assert.equal(policies.rows.length, 0, `run ${run}: venue.${table} has no policy: only the functions reach it`);
    }
    await db.exec(MENU_SCRIPT);
  }
  await db.close();
});

test("only runout_server may run 0222's functions; anon and authenticated can't, and nobody but the owner can touch the new tables", async () => {
  const db = await freshDatabase();
  for (const run of [1, 2]) {
    assert.deepEqual((await executable(db, "runout_server")).filter(IS_MENU), NAMES, `run ${run}: runout_server runs every one`);
    for (const role of ["anon", "authenticated", "public"]) {
      assert.deepEqual((await executable(db, role)).filter(IS_MENU), [], `run ${run}: ${role} runs none`);
    }
    for (const role of ["anon", "authenticated", "runout_server"]) {
      for (const table of Object.keys(COLUMNS)) {
        const { rows } = await db.query<{ any: boolean }>(
          `select has_table_privilege($1, $2::regclass, 'select, insert, update, delete, truncate, references, trigger')
                  or has_any_column_privilege($1, $2::regclass, 'select, insert, update, references') as any`,
          [role, `venue.${table}`],
        );
        assert.equal(rows[0].any, false, `run ${run}: ${role} has nothing on venue.${table}`);
      }
    }
    const { rows } = await db.query<{ usage: boolean; any: boolean }>(
      `select has_schema_privilege('runout_server', 'venue', 'usage') as usage,
              exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'venue'
                       and (has_table_privilege('runout_server', c.oid, 'select, insert, update, delete')
                            or has_any_column_privilege('runout_server', c.oid, 'select, insert, update'))) as any`,
    );
    assert.deepEqual(rows[0], { usage: false, any: false }, `run ${run}: box 8 still holds`);
    await db.exec(MENU_SCRIPT);
  }
  await db.exec("set role authenticated");
  await assert.rejects(() => db.query("select public.server_menu_read($1, $2)", [HALL, ANN]), /permission denied/);
  await assert.rejects(() => db.query("select * from venue.menu_items"), /permission denied/);
  await db.exec("reset role");
  await db.close();
});

test("on Supabase, service_role can't run them either (taken back by name)", async () => {
  const db = await freshDatabase("create role service_role nologin; alter default privileges in schema public grant all on functions to service_role;");
  assert.deepEqual((await executable(db, "service_role")).filter(IS_MENU), []);
  await db.close();
});

// ---------------------------------------------------------------------------
// Adds only
// ---------------------------------------------------------------------------

test("0222 adds only: run twice on a venue with table time and tabs, no row and nothing that was there changes", async () => {
  const db = await freshDatabase("", MIGRATION.replace(MENU_SCRIPT, ""));
  await db.exec(SEED);
  const tab = (await legacy(db, CAL, "select venue.start_tab($1, 'Walk-up') as r", [HALL]))[0].r as string;
  await legacy(db, CAL, "select venue.start_session($1, $2, 'Sam', $3) as r", [T1, R1, tab]);
  await server(db, "select public.server_floor_start($1, $2, $3, $4, 'Lee', null)", [HALL, DEE, T2, R1]);
  const rows = await oldRows(db);
  const catalogue = await oldCatalogue(db);
  const oldPath = await executable(db, "authenticated");

  await db.exec(MENU_SCRIPT);
  await db.exec(MENU_SCRIPT);
  assert.deepEqual(await oldRows(db), rows, "no venue row changed");
  const after = await oldCatalogue(db);
  assert.deepEqual({ ...after, functions: [] }, { ...catalogue, functions: [] }, "no column, trigger, policy, index or grant of the old tables changed");
  for (const f of catalogue.functions) assert.ok(after.functions.includes(f), `function kept as it was (0222 replaces nothing, 0221's included): ${f}`);
  assert.deepEqual(await executable(db, "authenticated"), oldPath, "the app's role runs exactly what it ran before");
  for (const table of Object.keys(COLUMNS)) {
    assert.deepEqual((await db.query(`select count(*)::int as n from venue.${table}`)).rows, [{ n: 0 }], `venue.${table} starts empty`);
  }
  // The floor still works through 0221 after 0222.
  const [read] = await server(db, "select public.server_floor_read($1, $2) as r", [HALL, CAL]);
  assert.equal(typeof read.r, "object");
  await db.close();
});

test("0222 is one DO block with no transaction control of its own, and writes, drops or alters nothing that was there", () => {
  const code = MENU_SCRIPT.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
  assert.match(code.trim(), /^do \$migration\$[\s\S]*\$migration\$;$/, "everything in one DO block");
  assert.doesNotMatch(code, /^\s*(begin|commit|rollback|start transaction)\s*;/im);
  const outsideBodies = code.replace(/\$fn\$[\s\S]*?\$fn\$/g, "");
  assert.doesNotMatch(outsideBodies, /\b(drop\s+table|drop\s+column|truncate|delete\s+from|update\s+(venue|public)\.|insert\s+into)\b/i, "adds only");
  assert.doesNotMatch(outsideBodies, new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(only\\s+)?venue\\.(${OLD_TABLES.join("|")})\\b`, "i"), "no table that was there is altered");
  assert.doesNotMatch(outsideBodies, /create\s+or\s+replace\s+function\s+(venue\.server_floor_|public\.server_floor_)/i, "no 0221 function is replaced");
});

// ---------------------------------------------------------------------------
// Each function checks the caller's role itself
// ---------------------------------------------------------------------------

/** A call of each function with arguments that would otherwise be fine, for `user`. */
const calls = (user: string | null): [string, string, unknown[]][] => [
  ["public.server_menu_read", "select public.server_menu_read($1, $2) as r", [HALL, user]],
  ["public.server_menu_item_add", "select public.server_menu_item_add($1, $2, 'Chips', 'Food', 400, true, null, 3) as r", [HALL, user]],
  ["public.server_menu_item_change", "select public.server_menu_item_change($1, $2, $3, null, null, 350, null, null, null) as r", [HALL, user, COLA]],
  ["public.server_tab_line_add", "select public.server_tab_line_add($1, $2, $3, $4, 1) as r", [HALL, user, MISSING, COLA]],
  ["public.server_tab_line_change", "select public.server_tab_line_change($1, $2, $3, $4, 2) as r", [HALL, user, MISSING, MISSING]],
  ["public.server_tab_line_remove", "select public.server_tab_line_remove($1, $2, $3, $4, 'Rang up twice') as r", [HALL, user, MISSING, MISSING]],
  ["public.server_tab_lines", "select public.server_tab_lines($1, $2, $3::uuid[]) as r", [HALL, user, `{${MISSING}}`]],
];

/** Every row of the menu tables, as text. */
async function menuRows(db: PGlite) {
  const out: string[] = [];
  for (const t of Object.keys(COLUMNS)) {
    const { rows } = await db.query<{ j: string }>(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]')::text as j from venue.${t} x`);
    out.push(rows[0].j);
  }
  return out;
}

test("every 0222 function refuses (42501) a user with no role at the venue, and a missing user, before reading or writing anything", async () => {
  const db = await menuDatabase();
  const before = await menuRows(db);
  for (const user of [EVE, null]) {
    for (const [name, sql, params] of calls(user)) await rejectsWith(() => server(db, sql, params), "42501", `${name} for ${user ?? "no user"}`);
  }
  assert.deepEqual(await menuRows(db), before);
  await db.close();
});

test("staff can't add or change menu items through 0222 (42501); a manager and an owner can; any staff reads the menu", async () => {
  const db = await menuDatabase();
  const before = await menuRows(db);
  for (const [name, sql, params] of calls(CAL).filter(([n]) => /item_add|item_change/.test(n))) {
    await rejectsWith(() => server(db, sql, params), "42501", `${name} as staff`);
  }
  assert.deepEqual(await menuRows(db), before);
  for (const user of [DEE, ANN]) {
    for (const [name, sql, params] of calls(user).filter(([n]) => /item_add|item_change/.test(n))) {
      const [row] = await server(db, sql, params);
      assert.equal(typeof row.r, "object", `${name} as ${user}`);
      assert.notEqual(row.r, null, `${name} as ${user}`);
    }
  }
  const [menu] = await server(db, "select public.server_menu_read($1, $2) as r", [HALL, CAL]);
  assert.equal(typeof menu.r, "object");
  await db.close();
});

test("a role changed or removed counts at once: a former manager's next menu change is refused, a removed staff member's next line too", async () => {
  const db = await menuDatabase();
  const tab = (await server(db, "select (public.server_floor_tab_open($1, $2, 'Walk-up') ->> 'tabId') as r", [HALL, CAL]))[0].r as string;
  await server(db, "select public.server_menu_item_change($1, $2, $3, null, null, 325, null, null, null)", [HALL, DEE, COLA]);
  await db.query("update venue.staff set role = 'staff' where venue_id = $1 and user_id = $2", [HALL, DEE]);
  await rejectsWith(() => server(db, "select public.server_menu_item_change($1, $2, $3, null, null, 350, null, null, null)", [HALL, DEE, COLA]), "42501", "demoted");
  await db.query("delete from venue.staff where venue_id = $1 and user_id = $2", [HALL, CAL]);
  await rejectsWith(() => server(db, "select public.server_tab_line_add($1, $2, $3, $4, 1)", [HALL, CAL, tab, COLA]), "42501", "removed");
  await db.close();
});

// ---------------------------------------------------------------------------
// What the functions do, seen in the tables
// ---------------------------------------------------------------------------

/** Opens a walk-up tab through 0221 as staff and returns its id. */
const openTab = async (db: PGlite, label = "Walk-up") =>
  (await server(db, "select (public.server_floor_tab_open($1, $2, $3) ->> 'tabId') as r", [HALL, CAL, label]))[0].r as string;
const stockOf = async (db: PGlite, item: string) => (await db.query<{ s: number | null }>("select stock_quantity as s from venue.menu_items where id = $1", [item])).rows[0].s;

test("a line added through 0222 is the signed-in user's, on the database's clock, with the item's name, price and the venue's currency copied", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  await server(db, "select public.server_tab_line_add($1, $2, $3, $4, 2)", [HALL, CAL, tab, WINGS]);
  const { rows } = await db.query<Record<string, unknown>>(
    `select venue_id::text, tab_id::text, menu_item_id::text, name, unit_price_cents, currency, quantity, added_by::text,
            added_at <= now() as clocked, removed_at, removed_by from venue.order_lines`,
  );
  assert.deepEqual(rows, [
    {
      venue_id: HALL,
      tab_id: tab,
      menu_item_id: WINGS,
      name: "Wings",
      unit_price_cents: 1299,
      currency: "CAD",
      quantity: 2,
      added_by: CAL,
      clocked: true,
      removed_at: null,
      removed_by: null,
    },
  ]);
  assert.equal(await stockOf(db, WINGS), 0, "both wings taken from stock in the same step");
  // A later price or name change changes no line.
  await server(db, "select public.server_menu_item_change($1, $2, $3, 'Hot wings', null, 1499, null, null, null)", [HALL, DEE, WINGS]);
  const again = await db.query<{ name: string; unit_price_cents: number }>("select name, unit_price_cents from venue.order_lines");
  assert.deepEqual(again.rows, [{ name: "Wings", unit_price_cents: 1299 }]);
  await db.close();
});

test("the database refuses in the domain's words: sold out, not enough, hidden, a closed tab, a line taken off twice; and nothing is written", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const add = (item: string, qty: number, onTab = tab) => server(db, "select public.server_tab_line_add($1, $2, $3, $4, $5)", [HALL, CAL, onTab, item, qty]);
  await rejectsSaying(() => add(WINGS, 3), notEnoughStock(2), "three wings with two left");
  assert.equal(await stockOf(db, WINGS), 2, "a refused add takes no stock");
  await add(WINGS, 2);
  await rejectsSaying(() => add(WINGS, 1), notEnoughStock(0), "sold out");
  await rejectsSaying(() => add(HIDDEN, 1), ITEM_HIDDEN, "hidden");
  const line = (await db.query<{ id: string }>("select id::text from venue.order_lines")).rows[0].id;
  await server(db, "select public.server_tab_line_remove($1, $2, $3, $4, 'Sent back')", [HALL, CAL, tab, line]);
  assert.equal(await stockOf(db, WINGS), 2, "taking the line off put both back");
  const removed = (await db.query<{ by: string; off: boolean }>("select removed_by::text as by, removed_at is not null as off from venue.order_lines where id = $1", [line])).rows[0];
  assert.deepEqual(removed, { by: CAL, off: true }, "the line keeps its row, with who took it off and when");
  await rejectsSaying(() => server(db, "select public.server_tab_line_remove($1, $2, $3, $4, 'Sent back')", [HALL, CAL, tab, line]), LINE_ALREADY_REMOVED, "twice");
  assert.equal(await stockOf(db, WINGS), 2, "a second take-off puts nothing back");
  // Closed the old path's way (there is no close route before POS4's checkout).
  await legacy(db, CAL, "update venue.sessions set ended_at = now() where id = $1", [tab]);
  const before = await menuRows(db);
  await rejectsSaying(() => add(COLA, 1), TAB_CLOSED, "on a closed tab");
  assert.deepEqual(await menuRows(db), before, "nothing written");
  await db.close();
});

test("lines go on tabs of the same venue only: another venue's item or tab, a table time's row, or nothing at all is no such row (null or refused), never a line", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const tt = (await server(db, "select (public.server_floor_start($1, $2, $3, $4, null, null) ->> 'tableTimeId') as r", [HALL, CAL, T1, R1]))[0].r as string;
  const theirTab = (await server(db, "select (public.server_floor_tab_open($1, $2, 'Theirs') ->> 'tabId') as r", [OTHER, EVE]))[0].r as string;
  for (const [what, onTab, item] of [
    ["their item on our tab", tab, THEIRS],
    ["our item on their tab", theirTab, COLA],
    ["a table time's row as the tab", tt, COLA],
    ["no such tab", MISSING, COLA],
    ["no such item", tab, MISSING],
  ] as const) {
    const done = await server(db, "select public.server_tab_line_add($1, $2, $3, $4, 1) as r", [HALL, CAL, onTab, item]).then(
      (rows) => rows[0].r,
      (e: Error) => e,
    );
    assert.ok(done === null || done instanceof Error, `${what}: ${JSON.stringify(done)}`);
  }
  assert.deepEqual((await db.query("select count(*)::int as n from venue.order_lines")).rows, [{ n: 0 }]);
  await db.close();
});

// ---------------------------------------------------------------------------
// Voids and quantity edits (decisions.md, Dec 23 POS3)
// ---------------------------------------------------------------------------

const addLine = async (db: PGlite, tab: string, item: string, qty: number, user = CAL) =>
  ((await server(db, "select (public.server_tab_line_add($1, $2, $3, $4, $5) -> 'line' ->> 'lineId') as r", [HALL, user, tab, item, qty]))[0].r as string);
const voidLine = (db: PGlite, tab: string, line: string, reason: string | null, user = CAL) =>
  server(db, "select public.server_tab_line_remove($1, $2, $3, $4, $5) as r", [HALL, user, tab, line, reason]);
const changeLine = (db: PGlite, tab: string, line: string, qty: number, user = CAL) =>
  server(db, "select public.server_tab_line_change($1, $2, $3, $4, $5) as r", [HALL, user, tab, line, qty]);

test("a void needs a reason: none or only spaces is refused in the domain's words and writes nothing; a reason is kept, cleaned, with who and when", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const line = await addLine(db, tab, WINGS, 2);
  const before = await menuRows(db);
  for (const reason of [null, "", "   ", "\u3000\n"]) {
    await rejectsSaying(() => voidLine(db, tab, line, reason), VOID_REASON_NEEDED, `reason ${JSON.stringify(reason)}`);
  }
  await refusedAny(() => voidLine(db, tab, line, "x".repeat(121)), "a reason over 120 characters");
  assert.deepEqual(await menuRows(db), before, "a refused void writes nothing and puts no stock back");
  // Any staff of the venue: staff, manager and owner each void one.
  const more = [await addLine(db, tab, COLA, 1), await addLine(db, tab, COLA, 1)];
  await voidLine(db, tab, line, "  Rang up twice  ", CAL);
  await voidLine(db, tab, more[0], "Spilled", DEE);
  await voidLine(db, tab, more[1], "Sent back", ANN);
  assert.equal(await stockOf(db, WINGS), 2, "both wings back");
  const { rows } = await db.query<{ id: string; by: string; reason: string; clocked: boolean }>(
    "select id::text, removed_by::text as by, removed_reason as reason, (removed_at <= now() and removed_at >= added_at) as clocked from venue.order_lines order by added_at, id",
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  assert.deepEqual(byId.get(line), { id: line, by: CAL, reason: "Rang up twice", clocked: true }, "who, why (trimmed) and when, on the database's clock");
  assert.deepEqual([byId.get(more[0])?.by, byId.get(more[0])?.reason], [DEE, "Spilled"]);
  assert.deepEqual([byId.get(more[1])?.by, byId.get(more[1])?.reason], [ANN, "Sent back"]);
  // Someone not on the staff: refused before anything is read.
  const other = await addLine(db, tab, COLA, 1);
  await rejectsWith(() => voidLine(db, tab, other, "Mine", EVE), "42501", "not on the staff");
  await db.close();
});

test("a void of a paid line (its tab closed) is refused and writes nothing; so is a void of a line already voided", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const line = await addLine(db, tab, WINGS, 1);
  await legacy(db, CAL, "update venue.sessions set ended_at = now() where id = $1", [tab]);
  const before = await menuRows(db);
  await rejectsSaying(() => voidLine(db, tab, line, "After paying"), TAB_CLOSED, "paid");
  assert.deepEqual(await menuRows(db), before);
  const open = await openTab(db, "Second");
  const again = await addLine(db, open, COLA, 1);
  await voidLine(db, open, again, "Wrong tab");
  await rejectsSaying(() => voidLine(db, open, again, "Again"), LINE_ALREADY_REMOVED, "twice");
  const kept = await db.query<{ reason: string }>("select removed_reason as reason from venue.order_lines where id = $1", [again]);
  assert.deepEqual(kept.rows, [{ reason: "Wrong tab" }], "the first reason stays");
  await db.close();
});

/** The quantity log, oldest first. */
const changesOf = async (db: PGlite) =>
  (
    await db.query<{ line: string; from: number; to: number; by: string; clocked: boolean }>(
      `select line_id::text as line, from_quantity as from, to_quantity as to, changed_by::text as by, changed_at <= now() as clocked
         from venue.order_line_changes order by changed_at, id`,
    )
  ).rows;

test("a quantity edit through 0222: stock follows (raise takes, lower gives back), the price stays, and every change is logged with who and when", async () => {
  const db = await menuDatabase();
  await db.query("update venue.menu_items set stock_quantity = 5 where id = $1", [WINGS]);
  const tab = await openTab(db);
  const line = await addLine(db, tab, WINGS, 1);
  assert.equal(await stockOf(db, WINGS), 4);
  await server(db, "select public.server_menu_item_change($1, $2, $3, null, null, 1499, null, null, null)", [HALL, DEE, WINGS]);
  const [up] = await changeLine(db, tab, line, 4, CAL);
  assert.equal(typeof up.r, "object", "the step's reply");
  assert.equal(await stockOf(db, WINGS), 1, "three more taken");
  await changeLine(db, tab, line, 2, DEE);
  assert.equal(await stockOf(db, WINGS), 3, "two given back");
  const row = await db.query<{ quantity: number; unit_price_cents: number; removed_at: unknown }>("select quantity, unit_price_cents, removed_at from venue.order_lines where id = $1", [line]);
  assert.deepEqual(row.rows, [{ quantity: 2, unit_price_cents: 1299, removed_at: null }], "the price copied when it was added");
  assert.deepEqual(await changesOf(db), [
    { line, from: 1, to: 4, by: CAL, clocked: true },
    { line, from: 4, to: 2, by: DEE, clocked: true },
  ]);
  // The same quantity again: nothing moves, nothing logged.
  await changeLine(db, tab, line, 2, ANN);
  assert.equal(await stockOf(db, WINGS), 3);
  assert.equal((await changesOf(db)).length, 2);
  // Unlimited: no count to move.
  const cola = await addLine(db, tab, COLA, 1);
  await changeLine(db, tab, cola, 99);
  await changeLine(db, tab, cola, 1);
  assert.equal(await stockOf(db, COLA), null);
  await db.close();
});

test("a quantity edit is refused in the domain's words and writes nothing: not enough left, hidden on a raise, a closed (paid) tab, a voided line; out of range or not on the staff", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const line = await addLine(db, tab, WINGS, 1); // one wing left
  const before = await menuRows(db);
  const log = await changesOf(db);
  await rejectsSaying(() => changeLine(db, tab, line, 3), notEnoughStock(1), "two more with one left");
  await refusedAny(() => changeLine(db, tab, line, 0), "quantity 0 (void it instead)");
  await refusedAny(() => changeLine(db, tab, line, 100), "quantity 100");
  await rejectsWith(() => changeLine(db, tab, line, 2, EVE), "42501", "not on the staff");
  assert.deepEqual(await menuRows(db), before);
  // Hidden: no more of it, but fewer is fine.
  await changeLine(db, tab, line, 2);
  await db.query("update venue.menu_items set available = false where id = $1", [WINGS]);
  await rejectsSaying(() => changeLine(db, tab, line, 3), ITEM_HIDDEN, "raise a hidden item");
  await changeLine(db, tab, line, 1);
  assert.equal(await stockOf(db, WINGS), 1, "the lowered one back");
  // A voided line, then a closed tab.
  const other = await addLine(db, tab, COLA, 2);
  await voidLine(db, tab, other, "Wrong drink");
  await rejectsSaying(() => changeLine(db, tab, other, 1), LINE_ALREADY_REMOVED, "a voided line");
  await legacy(db, CAL, "update venue.sessions set ended_at = now() where id = $1", [tab]);
  const closed = await menuRows(db);
  await rejectsSaying(() => changeLine(db, tab, line, 2), TAB_CLOSED, "a paid line");
  assert.deepEqual(await menuRows(db), closed, "nothing written on the closed tab");
  assert.equal((await changesOf(db)).length, log.length + 2, "only the two edits that went through are logged");
  await db.close();
});

test("a quantity edit or a void of another tab's line, another venue's line or no such line is no such row (null or refused), never a change", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const other = await openTab(db, "Other");
  const line = await addLine(db, tab, COLA, 1);
  const theirTab = (await server(db, "select (public.server_floor_tab_open($1, $2, 'Theirs') ->> 'tabId') as r", [OTHER, EVE]))[0].r as string;
  const theirs = (await server(db, "select (public.server_tab_line_add($1, $2, $3, $4, 1) -> 'line' ->> 'lineId') as r", [OTHER, EVE, theirTab, THEIRS]))[0].r as string;
  const before = await menuRows(db);
  for (const [what, onTab, l] of [
    ["another tab's line", other, line],
    ["their line by our tab", tab, theirs],
    ["their tab", theirTab, theirs],
    ["no such line", tab, MISSING],
    ["no such tab", MISSING, line],
  ] as const) {
    for (const [verb, run] of [
      ["change", () => changeLine(db, onTab, l, 2)],
      ["void", () => voidLine(db, onTab, l, "Why")],
    ] as const) {
      const done = await run().then(
        (rows) => rows[0].r,
        (e: Error) => e,
      );
      assert.ok(done === null || done instanceof Error, `${verb} ${what}: ${JSON.stringify(done)}`);
    }
  }
  assert.deepEqual(await menuRows(db), before, "nothing written");
  await db.close();
});

test("the void and change tables refuse what the rules forbid even from the database's owner", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const line = await addLine(db, tab, COLA, 1);
  const bad = (sql: string, params: unknown[], what: string) => assert.rejects(() => db.query(sql, params), /./, what);
  await bad("update venue.order_lines set removed_at = now() where id = $1", [line], "off with no reason");
  await bad("update venue.order_lines set removed_reason = 'Why' where id = $1", [line], "a reason on a line still on the tab");
  await bad("update venue.order_lines set removed_at = now(), removed_reason = $2 where id = $1", [line, "x".repeat(121)], "a reason over 120 characters");
  const change = "insert into venue.order_line_changes (venue_id, line_id, from_quantity, to_quantity) values ($1, $2, $3, $4)";
  await bad(change, [HALL, line, 2, 2], "from and to the same");
  await bad(change, [HALL, line, 1, 0], "to 0");
  await bad(change, [HALL, line, 1, 100], "to 100");
  await bad(change, [OTHER, line, 1, 2], "another venue's line");
  await bad(change, [HALL, MISSING, 1, 2], "no such line");
  await db.query(change, [HALL, line, 1, 2]);
  await db.close();
});

// ---------------------------------------------------------------------------
// The tables' own backstops, for a write that skips the functions (as the owner)
// ---------------------------------------------------------------------------

test("the tables refuse what the rules forbid even from the database's owner", async () => {
  const db = await menuDatabase();
  const tab = await openTab(db);
  const rejects = (sql: string, params: unknown[], what: string) => assert.rejects(() => db.query(sql, params), /./, what);
  await rejects("update venue.menu_items set stock_quantity = -1 where id = $1", [WINGS], "stock below zero");
  await rejects("update venue.menu_items set price_cents = -1 where id = $1", [COLA], "a price below zero");
  await rejects("update venue.menu_items set price_cents = 1000001 where id = $1", [COLA], "a price over $10,000");
  await rejects("insert into venue.menu_items (venue_id, name, price_cents, currency) values ($1, 'Euro', 100, 'EUR')", [HALL], "another currency");
  const line = `insert into venue.order_lines (venue_id, tab_id, menu_item_id, name, unit_price_cents, currency, quantity) values ($1, $2, $3, 'X', 100, 'CAD', $4)`;
  await rejects(line, [HALL, tab, COLA, 0], "a quantity of 0");
  await rejects(line, [HALL, tab, COLA, 100], "a quantity of 100");
  await rejects(line, [HALL, tab, THEIRS, 1], "another venue's item");
  await rejects(line, [OTHER, tab, THEIRS, 1], "another venue's tab");
  await db.query(line, [HALL, tab, COLA, 1]);
  await rejects("delete from venue.menu_items where id = $1", [COLA], "an item with a line can't be deleted");
  await rejects("update venue.venues set currency = 'USD' where id = $1", [HALL], "the venue's currency, while it has menu items");
  await db.close();
});

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

test("migration order: 0222 follows 0221 in the point-of-sale block", () => {
  const dev = ["0001_a.sql", "0002_a.sql", "0003_a.sql", "0004_a.sql", "0005_a.sql", "0006_a.sql", "0190_v.sql"];
  assert.deepEqual(migrationOrder([...dev, "0221_venue_floor_server.sql", "0222_venue_menu.sql"], []).slice(-2), ["0221_venue_floor_server.sql", "0222_venue_menu.sql"]);
  assert.throws(() => migrationOrder([...dev, "0222_venue_menu.sql"], []), /missing/, "0222 needs 0221");
  const floorScript = readFileSync(new URL("../supabase/migrations/0221_venue_floor_server.sql", import.meta.url), "utf8");
  assert.ok(MIGRATION.includes(MENU_SCRIPT), "0222 is in the migration script");
  assert.ok(MIGRATION.indexOf(MENU_SCRIPT) > MIGRATION.indexOf(floorScript), "after 0221");
});
