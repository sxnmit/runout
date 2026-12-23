// POS1, 0221_venue_floor_server.sql: the floor's server path in the database.
// Written test-first by the Team C Tester. What is checked here:
//   - the shape: 0221's functions exist, run as their owner with a fixed
//     search_path, and only runout_server may run them; runout_server still
//     has nothing in the venue schema (0017, Sunny's box 8);
//   - adds only: running 0221 (twice) on a database with venues, tables,
//     rates, table time and tabs changes no row and nothing the old path uses;
//   - each function checks the caller's venue role itself (42501), and 0006's
//     triggers still guard every write that comes through them;
//   - the names staff type: @runout/domain/venue-floor cleans and limits them
//     exactly as venue.tidy_label and 0006's checks do;
//   - migration numbering: 0221 starts the point-of-sale block.
// The routes on top are in packages/api/tests/venue-floor-*.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { checkFloorLabel } from "@runout/domain/venue-floor";
import { BLOCK_STARTS, freshDatabase, MIGRATION, migrationOrder } from "../src/local.ts";

const FLOOR_SCRIPT = readFileSync(new URL("../supabase/migrations/0221_venue_floor_server.sql", import.meta.url), "utf8");

/** 0221's functions, with their arguments: the only floor functions runout_server may run. */
const FLOOR_FUNCTIONS: Record<string, string> = {
  "public.server_floor_end": "p_venue uuid, p_user uuid, p_session uuid",
  "public.server_floor_move": "p_venue uuid, p_user uuid, p_session uuid, p_table uuid, p_rate uuid",
  "public.server_floor_rate_add": "p_venue uuid, p_user uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer",
  "public.server_floor_rate_change":
    "p_venue uuid, p_user uuid, p_rate uuid, p_label text, p_hourly_cents integer, p_peak_hourly_cents integer, p_active boolean, p_sort_order integer",
  "public.server_floor_read": "p_venue uuid, p_user uuid",
  "public.server_floor_start": "p_venue uuid, p_user uuid, p_table uuid, p_rate uuid, p_label text, p_tab uuid",
  "public.server_floor_tab": "p_venue uuid, p_user uuid, p_tab uuid",
  "public.server_floor_tab_open": "p_venue uuid, p_user uuid, p_label text",
  "public.server_floor_tab_rename": "p_venue uuid, p_user uuid, p_tab uuid, p_label text",
  "public.server_floor_table_add": "p_venue uuid, p_user uuid, p_number integer, p_name text, p_size text, p_status text",
  "public.server_floor_table_change": "p_venue uuid, p_user uuid, p_table uuid, p_number integer, p_name text, p_size text, p_status text",
};
const NAMES = Object.keys(FLOOR_FUNCTIONS).sort();

const ANN = "00000000-0000-4000-8000-00000000000a"; // owner
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff
const DEE = "00000000-0000-4000-8000-00000000000d"; // manager
const EVE = "00000000-0000-4000-8000-00000000000e"; // signed in, on no staff
const HALL = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const T1 = "11000000-0000-4000-8000-000000000001";
const T2 = "11000000-0000-4000-8000-000000000002";
const T_OTHER = "11000000-0000-4000-8000-000000000009";
const R1 = "12000000-0000-4000-8000-000000000001";
const R_OFF = "12000000-0000-4000-8000-000000000002";
const MISSING = "00000000-0000-4000-8000-000000000999";

/** Ann's hall (Cal staff, Dee manager) with tables 1 and 2, a rate and a turned-off rate; another venue with one table. */
const SEED = `
  insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${DEE}'), ('${EVE}');
  insert into venue.venues (id, name, timezone, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', '{5}', 20, 2), ('${OTHER}', 'Elsewhere', 'America/Toronto', '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values
    ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${CAL}', 'staff'), ('${HALL}', '${DEE}', 'manager'), ('${OTHER}', '${EVE}', 'owner');
  insert into venue.tables (id, venue_id, number) values ('${T1}', '${HALL}', 1), ('${T2}', '${HALL}', 2), ('${T_OTHER}', '${OTHER}', 1);
  insert into venue.rates (id, venue_id, label, hourly_cents, peak_hourly_cents) values ('${R1}', '${HALL}', 'Standard', 1200, 1800);
  insert into venue.rates (id, venue_id, label, hourly_cents, active) values ('${R_OFF}', '${HALL}', 'Old', 900, false);
`;

async function floorDatabase() {
  const db = await freshDatabase();
  await db.exec(SEED);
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

/** Every row of every venue table, in a fixed order, as text: what "no data changes" compares. */
async function venueRows(db: PGlite) {
  const out: Record<string, string> = {};
  for (const t of ["venues", "staff", "invites", "tables", "rates", "sessions"]) {
    const { rows } = await db.query<{ j: string }>(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]')::text as j from venue.${t} x`);
    out[t] = rows[0].j;
  }
  return out;
}

/** How many rows each table in our schemas holds. */
async function rowCounts(db: PGlite) {
  const { rows } = await db.query<{ t: string; n: string }>(
    `select table_schema || '.' || table_name as t,
            (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text as n
       from information_schema.tables
      where table_schema in ('public', 'venue', 'league', 'practice', 'auth') and table_type = 'BASE TABLE' order by 1`,
  );
  return rows;
}

/** What the old path and the database's guards are made of: columns, triggers, policies, indexes and every grant in the venue schema. */
async function venueCatalogue(db: PGlite) {
  const q = async (sql: string) => (await db.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    columns: await q(`select table_name || '.' || column_name || ':' || data_type || ':' || coalesce(column_default, '') as x
                        from information_schema.columns where table_schema = 'venue' order by 1`),
    triggers: await q(`select c.relname || '.' || t.tgname || ':' || t.tgenabled::text as x from pg_trigger t join pg_class c on c.oid = t.tgrelid
                         join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'venue' and not t.tgisinternal order by 1`),
    policies: await q(`select tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ',') || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') as x
                         from pg_policies where schemaname = 'venue' order by 1`),
    indexes: await q(`select indexdef as x from pg_indexes where schemaname = 'venue' order by 1`),
    tableGrants: await q(`select grantee || ':' || table_name || ':' || privilege_type as x from information_schema.role_table_grants
                            where table_schema = 'venue' order by 1`),
    columnGrants: await q(`select grantee || ':' || table_name || '.' || column_name || ':' || privilege_type as x from information_schema.column_privileges
                             where table_schema = 'venue' and grantee in ('anon', 'authenticated', 'runout_server') order by 1`),
    functions: await q(`select p.oid::regprocedure::text || ':' || md5(p.prosrc) || ':' || coalesce(array_to_string(p.proacl, ','), '') as x
                          from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'venue' order by 1`),
  };
}

async function executable(db: PGlite, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select distinct n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'venue') and has_function_privilege($1, p.oid, 'execute') order by 1`,
    [role],
  );
  return rows.map((r) => r.name);
}

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

test("0221's functions exist with their arguments, run as their owner with search_path '', also after running everything again", async () => {
  const db = await freshDatabase();
  for (let run = 0; run < 3; run++) {
    const { rows } = await db.query<{ name: string; args: string; definer: boolean; config: string[] | null; volatile: string }>(
      `select n.nspname || '.' || p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as definer,
              p.proconfig as config, p.provolatile as volatile
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'server\\_floor\\_%' order by 1`,
    );
    assert.deepEqual(rows.map((r) => r.name), NAMES, `run ${run + 1}: exactly 0221's functions, one of each`);
    for (const r of rows) {
      assert.equal(r.args, FLOOR_FUNCTIONS[r.name], `${r.name}'s arguments`);
      assert.equal(r.definer, true, `${r.name} is security definer`);
      assert.deepEqual(r.config, ['search_path=""'], `${r.name} fixes its search_path`);
    }
    await db.exec(run === 0 ? MIGRATION : FLOOR_SCRIPT);
  }
  await db.close();
});

test("only runout_server may run 0221's functions; anon and authenticated can't, and the server's login still has nothing in the venue schema", async () => {
  const db = await freshDatabase();
  for (const run of [1, 2]) {
    const mine = (await executable(db, "runout_server")).filter((f) => f.startsWith("public.server_floor_"));
    assert.deepEqual(mine, NAMES, `run ${run}: runout_server runs every one`);
    for (const role of ["anon", "authenticated", "public"]) {
      const theirs = (await executable(db, role)).filter((f) => f.startsWith("public.server_floor_"));
      assert.deepEqual(theirs, [], `run ${run}: ${role} runs none`);
    }
    const { rows } = await db.query<{ usage: boolean; any: boolean }>(
      `select has_schema_privilege('runout_server', 'venue', 'usage') as usage,
              exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'venue'
                       and (has_table_privilege('runout_server', c.oid, 'select, insert, update, delete')
                            or has_any_column_privilege('runout_server', c.oid, 'select, insert, update'))) as any`,
    );
    assert.deepEqual(rows[0], { usage: false, any: false }, `run ${run}: box 8 still holds`);
    await db.exec(FLOOR_SCRIPT);
  }
  await db.exec("set role authenticated");
  await assert.rejects(() => db.query("select public.server_floor_read($1, $2)", [HALL, ANN]), /permission denied/);
  await db.exec("reset role");
  await db.close();
});

test("on Supabase, service_role can't run them either (taken back by name)", async () => {
  const db = await freshDatabase(
    "create role service_role nologin; alter default privileges in schema public grant all on functions to service_role;",
  );
  assert.deepEqual((await executable(db, "service_role")).filter((f) => f.startsWith("public.server_floor_")), []);
  await db.close();
});

// ---------------------------------------------------------------------------
// Adds only
// ---------------------------------------------------------------------------

test("0221 adds only: run twice on a venue with table time and tabs, no row and nothing of the old path changes", async () => {
  const db = await freshDatabase(
    "",
    // Everything up to 0221, then the seed and some old-path play, then 0221 twice.
    MIGRATION.replace(FLOOR_SCRIPT, ""),
  );
  await db.exec(SEED);
  const tab = (await legacy(db, CAL, "select venue.start_tab($1, 'Walk-up') as r", [HALL]))[0].r as string;
  const running = (await legacy(db, CAL, "select venue.start_session($1, $2, 'Sam', $3) as r", [T1, R1, tab]))[0].r as string;
  const other = (await legacy(db, DEE, "select venue.start_session($1, $2) as r", [T2, R1]))[0].r as string;
  await legacy(db, DEE, "select venue.end_session($1)", [other]);
  const rows = await venueRows(db);
  const catalogue = await venueCatalogue(db);
  const oldPath = await executable(db, "authenticated");
  const counts = await rowCounts(db);

  await db.exec(FLOOR_SCRIPT);
  await db.exec(FLOOR_SCRIPT);
  assert.deepEqual(await venueRows(db), rows, "no venue row changed");
  const after = await venueCatalogue(db);
  assert.deepEqual({ ...after, functions: [] }, { ...catalogue, functions: [] }, "no column, trigger, policy, index or grant in the venue schema changed");
  for (const f of catalogue.functions) assert.ok(after.functions.includes(f), `venue function kept as it was: ${f}`);
  assert.deepEqual(await rowCounts(db), counts, "no row added or removed anywhere");
  assert.deepEqual(await executable(db, "authenticated"), oldPath, "the app's role runs exactly what it ran before");

  // The old path still works after 0221: end, move and close as before.
  await legacy(db, CAL, "select venue.move_session($1, $2)", [running, T2]);
  await legacy(db, CAL, "update venue.sessions set ended_at = now() where id = $1", [tab]);
  const open = await db.query("select 1 from venue.sessions where ended_at is null and (id = $1 or tab_id = $1)", [tab]);
  assert.equal(open.rows.length, 0, "closing the tab stopped its clock, as 0006 says");
  await db.close();
});

test("0221 is one DO block with no transaction control of its own (the staging apply job wraps each file)", () => {
  const code = FLOOR_SCRIPT.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
  assert.match(code.trim(), /^do \$migration\$[\s\S]*\$migration\$;$/, "everything in one DO block");
  assert.doesNotMatch(code, /^\s*(begin|commit|rollback|start transaction)\s*;/im);
  // Outside the function bodies (which write sessions when called), the script itself writes and drops nothing.
  const outsideBodies = code.replace(/\$fn\$[\s\S]*?\$fn\$/g, "");
  assert.doesNotMatch(outsideBodies, /\b(drop|truncate|alter\s+table|delete\s+from|update\s+(venue|public)\.|insert\s+into)\b/i, "adds only");
});

// ---------------------------------------------------------------------------
// Each function checks the caller's role itself
// ---------------------------------------------------------------------------

/** A call of each function with arguments that would otherwise be fine, for `user`. */
const calls = (user: string | null): [string, string, unknown[]][] => [
  ["public.server_floor_read", "select public.server_floor_read($1, $2) as r", [HALL, user]],
  ["public.server_floor_tab", "select public.server_floor_tab($1, $2, $3) as r", [HALL, user, MISSING]],
  ["public.server_floor_table_add", "select public.server_floor_table_add($1, $2, 7, null, '9ft', 'available') as r", [HALL, user]],
  ["public.server_floor_table_change", "select public.server_floor_table_change($1, $2, $3, 1, 'Front', '9ft', 'available') as r", [HALL, user, T1]],
  ["public.server_floor_rate_add", "select public.server_floor_rate_add($1, $2, 'Late', 1000, null, true, 5) as r", [HALL, user]],
  ["public.server_floor_rate_change", "select public.server_floor_rate_change($1, $2, $3, 'Standard', 1300, 1800, true, 0) as r", [HALL, user, R1]],
  ["public.server_floor_start", "select public.server_floor_start($1, $2, $3, $4, 'Sam', null) as r", [HALL, user, T1, R1]],
  ["public.server_floor_end", "select public.server_floor_end($1, $2, $3) as r", [HALL, user, MISSING]],
  ["public.server_floor_move", "select public.server_floor_move($1, $2, $3, $4, null) as r", [HALL, user, MISSING, T2]],
  ["public.server_floor_tab_open", "select public.server_floor_tab_open($1, $2, 'Walk-up') as r", [HALL, user]],
  ["public.server_floor_tab_rename", "select public.server_floor_tab_rename($1, $2, $3, 'X') as r", [HALL, user, MISSING]],
];

test("every 0221 function refuses (42501) a user with no role at the venue, and a missing user, before reading or writing anything", async () => {
  const db = await floorDatabase();
  const before = await venueRows(db);
  for (const user of [EVE, null]) {
    for (const [name, sql, params] of calls(user)) await rejectsWith(() => server(db, sql, params), "42501", `${name} for ${user ?? "no user"}`);
  }
  assert.deepEqual(await venueRows(db), before);
  await db.close();
});

test("staff can't change tables or rates through 0221 (42501), and change nothing; any staff can run the floor's other functions", async () => {
  const db = await floorDatabase();
  const before = await venueRows(db);
  for (const [name, sql, params] of calls(CAL).filter(([n]) => /table_add|table_change|rate_add|rate_change/.test(n))) {
    await rejectsWith(() => server(db, sql, params), "42501", `${name} as staff`);
  }
  assert.deepEqual(await venueRows(db), before);
  // A manager may. Each answers one jsonb object.
  for (const [name, sql, params] of calls(DEE).filter(([n]) => /table_add|table_change|rate_add|rate_change/.test(n))) {
    const [row] = await server(db, sql, params);
    assert.equal(typeof row.r, "object", name);
    assert.notEqual(row.r, null, name);
  }
  // Staff read the floor and open a tab.
  const [floor] = await server(db, "select public.server_floor_read($1, $2) as r", [HALL, CAL]);
  assert.equal(typeof floor.r, "object");
  const [tab] = await server(db, "select public.server_floor_tab_open($1, $2, 'Walk-up') as r", [HALL, CAL]);
  assert.equal((tab.r as { label?: string }).label, "Walk-up");
  await db.close();
});

test("a role changed or removed counts at once: a former manager's next table change is refused", async () => {
  const db = await floorDatabase();
  await server(db, "select public.server_floor_table_add($1, $2, 8, null, '9ft', 'available')", [HALL, DEE]);
  await db.query("update venue.staff set role = 'staff' where venue_id = $1 and user_id = $2", [HALL, DEE]);
  await rejectsWith(() => server(db, "select public.server_floor_table_add($1, $2, 9, null, '9ft', 'available')", [HALL, DEE]), "42501", "demoted");
  await db.query("delete from venue.staff where venue_id = $1 and user_id = $2", [HALL, CAL]);
  await rejectsWith(() => server(db, "select public.server_floor_tab_open($1, $2, 'Walk-up')", [HALL, CAL]), "42501", "removed");
  await db.close();
});

// ---------------------------------------------------------------------------
// 0006's triggers still guard what comes through 0221
// ---------------------------------------------------------------------------

test("table time started through 0221 is the signed-in user's, on the database's clock, at the rate's price, with the venue's peak hours copied", async () => {
  const db = await floorDatabase();
  const [made] = await server(db, "select public.server_floor_start($1, $2, $3, $4, '  Sam  ', null) as r", [HALL, CAL, T1, R1]);
  const id = (made.r as { tableTimeId?: string; id?: string }).tableTimeId ?? (made.r as { id?: string }).id;
  assert.ok(id, `the reply names the new table time: ${JSON.stringify(made.r)}`);
  const { rows } = await db.query<Record<string, unknown>>(
    `select opened_by::text, label, hourly_cents, peak_hourly_cents, currency, timezone, peak_days, peak_start_hour, peak_end_hour,
            started_at = (select started_at from venue.sessions t where t.id = s.tab_id) as same_clock, source
       from venue.sessions s where s.id = $1`,
    [id],
  );
  assert.deepEqual(rows[0], {
    opened_by: CAL,
    label: "Sam",
    hourly_cents: 1200,
    peak_hourly_cents: 1800,
    currency: "CAD",
    timezone: "America/Toronto",
    peak_days: [5],
    peak_start_hour: 20,
    peak_end_hour: 2,
    same_clock: true,
    source: "walk_in",
  });
  await db.close();
});

test("0006's rules hold for 0221's writes even when the server skips its own checks", async () => {
  const db = await floorDatabase();
  await server(db, "select public.server_floor_start($1, $2, $3, $4, null, null)", [HALL, CAL, T1, R1]);
  const before = await venueRows(db);
  const bad: [string, unknown[], RegExp][] = [
    ["select public.server_floor_start($1, $2, $3, $4, null, null)", [HALL, CAL, T1, R1], /already|in use/i],
    ["select public.server_floor_start($1, $2, $3, $4, null, null)", [HALL, CAL, T2, R_OFF], /turned off/],
    ["select public.server_floor_start($1, $2, $3, $4, null, null)", [HALL, CAL, T_OTHER, R1], /not found/],
    ["select public.server_floor_start($1, $2, $3, $4, null, null)", [HALL, CAL, T2, MISSING], /rate was not found/],
  ];
  for (const [sql, params, message] of bad) {
    await assert.rejects(() => server(db, sql, params), (e: Error) => message.test(e.message), `${params.join(", ")}`);
  }
  assert.deepEqual(await venueRows(db), before, "nothing written by a refused start");
  await db.close();
});

// ---------------------------------------------------------------------------
// Names: the domain and 0006 agree
// ---------------------------------------------------------------------------

test("checkFloorLabel cleans names exactly as venue.tidy_label does, and limits them where 0006 does", async () => {
  const db = await freshDatabase();
  const samples = [
    "Sam",
    "  Sam  ",
    "\t\nSam Lee\r\n",
    "\u000bSam\u000c",
    "\u00a0Sam\u00a0",
    "\u2003Sam\u3000",
    "\ufeffSam",
    "Sam\u200b",
    "   ",
    "",
    "\u{1F3B1}".repeat(60),
    "\u{1F3B1}".repeat(61),
    "a".repeat(60),
    ` ${"a".repeat(61)} `,
    "e\u0301".repeat(30),
    "e\u0301".repeat(31),
  ];
  for (const s of samples) {
    const { rows } = await db.query<{ tidy: string | null; len: number | null }>("select venue.tidy_label($1) as tidy, length(venue.tidy_label($1)) as len", [s]);
    const sql = rows[0];
    const ours = checkFloorLabel(s, "table-time");
    const label = JSON.stringify(s);
    if (sql.len !== null && sql.len > 60) {
      assert.equal(ours.ok, false, `${label}: 0006 refuses ${sql.len} characters`);
    } else {
      assert.deepEqual(ours, { ok: true, label: sql.tidy }, label);
    }
  }
  await db.close();
});

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

test("migration order: 0221 starts the point-of-sale block after any lower number; inside it there are no gaps", () => {
  assert.ok(BLOCK_STARTS.includes(221));
  const dev = ["0001_a.sql", "0002_a.sql", "0003_a.sql", "0004_a.sql", "0005_a.sql", "0006_a.sql", "0190_v.sql"];
  assert.deepEqual(migrationOrder([...dev, "0221_venue_floor_server.sql"], []).at(-1), "0221_venue_floor_server.sql");
  assert.deepEqual(migrationOrder([...dev, "0221_a.sql", "0222_b.sql", "0223_c.sql"], []).slice(-3), ["0221_a.sql", "0222_b.sql", "0223_c.sql"]);
  assert.throws(() => migrationOrder([...dev, "0221_a.sql", "0223_b.sql"], []), /0222 is missing/, "no gap inside the block");
  assert.throws(() => migrationOrder([...dev, "0222_a.sql"], []), /missing/, "only the block's first number may jump");
  assert.throws(() => migrationOrder([...dev, "0220_a.sql"], []), /missing/, "0220 is not a block start");
});
