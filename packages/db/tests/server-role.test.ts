// 0012_server_role.sql: the server's least-privilege role, and proof that it
// changes nothing for the public roles while save_tournament still lives.
// Catalogue tests here read Postgres's own records of who may do what, so a
// later migration that hands out more shows up by name.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase, migrationOrder, pgliteStore, WAITING_FOR } from "../src/local.ts";

const KEY = "k".repeat(24);

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

/** Every grant `role` holds on a table or view outside Postgres's own schemas, as "schema.table: privileges". */
async function tableGrants(db: PGlite, role: string) {
  const { rows } = await db.query<{ grant: string }>(
    `select n.nspname || '.' || c.relname || ': ' || string_agg(p.privilege, ', ' order by p.privilege) as grant
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(privilege)
      where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
        and c.relkind in ('r', 'v', 'm', 'p', 'f')
        and has_table_privilege($1, c.oid, p.privilege)
      group by n.nspname, c.relname order by 1`,
    [role],
  );
  return rows.map((r) => r.grant);
}

/** Columns `role` may update in our schemas, as "schema.table.column", where it has no update on the whole table. */
async function updatableColumns(db: PGlite, role: string) {
  const { rows } = await db.query<{ col: string }>(
    `select n.nspname || '.' || c.relname || '.' || a.attname as col
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'venue') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and has_column_privilege($1, c.oid, a.attnum, 'UPDATE')
      order by 1`,
    [role],
  );
  return rows.map((r) => r.col);
}

/** Functions in our schemas `role` may execute (auth belongs to Supabase). */
async function executable(db: PGlite, role: string) {
  const { rows } = await db.query<{ name: string }>(
    `select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'venue') and has_function_privilege($1, p.oid, 'execute')
      order by 1`,
    [role],
  );
  return rows.map((r) => r.name);
}

test("runout_server can read and insert the event and sign-up tables, update only what a save, a sign-up or a director's sign-up change writes, count requests, and nothing else", async () => {
  const db = await freshDatabase();
  for (let run = 0; run < 2; run++) {
    assert.deepEqual(await tableGrants(db, "runout_server"), [
      "public.api_limits: DELETE, INSERT, SELECT",
      "public.players: INSERT, SELECT",
      "public.registrations: INSERT, SELECT",
      "public.signup_settings: SELECT",
      "public.tournament_keys: INSERT, SELECT",
      "public.tournaments: INSERT, SELECT",
    ]);
    assert.deepEqual(await updatableColumns(db, "runout_server"), [
      "public.api_limits.count",
      "public.registrations.created_at",
      "public.registrations.email",
      "public.registrations.fargo_id",
      "public.registrations.fargo_rating",
      "public.registrations.name",
      "public.registrations.phone",
      "public.registrations.skill",
      "public.registrations.status",
      // Slice 4 (0016): a director opens, closes and caps sign-ups through the server. The lock needs one of them too.
      "public.signup_settings.cap",
      "public.signup_settings.open",
      "public.tournament_keys.last_save_hash",
      "public.tournament_keys.last_save_id",
      "public.tournament_keys.private",
      "public.tournaments.rev",
      "public.tournaments.state",
      "public.tournaments.updated_at",
    ]);
    assert.deepEqual(
      await executable(db, "runout_server"),
      ["public.server_signup_code"],
      "only 0018's private code for a sign-up it just wrote: the rules are in the server",
    );
    await db.exec(MIGRATION);
  }
  await db.close();
});

test("runout_server can load an event and read its revision with 0012's grants alone; the public roles cannot read the private copy", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query("select public.save_tournament($1, $2, $3, $4, 0)", ["load0001", KEY, JSON.stringify({ id: "load0001" }), JSON.stringify({ id: "load0001", secret: 1 })]);
  await db.exec("reset role");
  const server = pgliteStore(db);
  assert.deepEqual(await server.loadEvent("load0001", () => true), { priv: { id: "load0001", secret: 1 }, pub: { id: "load0001" }, rev: 1 });
  assert.equal(await server.readRev("load0001"), 1);
  for (const role of ["anon", "authenticated"] as const) {
    await refuses(() => pgliteStore(db, role).loadEvent("load0001", () => true), /permission denied/);
  }
  await db.close();
});

test("runout_server has no login, no special powers, and owns nothing", async () => {
  const db = await freshDatabase();
  const { rows } = await db.query<Record<string, boolean>>(
    `select rolcanlogin, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
       from pg_roles where rolname = 'runout_server'`,
  );
  assert.deepEqual(rows[0], {
    rolcanlogin: false,
    rolsuper: false,
    rolinherit: false,
    rolcreaterole: false,
    rolcreatedb: false,
    rolreplication: false,
    rolbypassrls: false,
  });
  const owned = await db.query("select c.relname from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = 'runout_server'");
  assert.equal(owned.rows.length, 0);
  const member = await db.query("select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'runout_server'");
  assert.equal(member.rows.length, 0, "it is in no other role, so it inherits nothing");
  await db.close();
});

test("a login turned on by hand survives running the scripts again, and the new columns keep their values", async () => {
  const db = await freshDatabase();
  await db.exec("alter role runout_server login");
  await db.exec(`
    insert into public.tournaments (id, state) values ('rerun001', '{"id":"rerun001"}');
    insert into public.tournament_keys (id, key_hash, last_save_id, last_save_hash) values ('rerun001', 'h', 'save-1', 'body-hash');
  `);
  await db.exec(MIGRATION);
  assert.equal((await db.query<{ rolcanlogin: boolean }>("select rolcanlogin from pg_roles where rolname = 'runout_server'")).rows[0].rolcanlogin, true);
  assert.deepEqual((await db.query("select last_save_id, last_save_hash from public.tournament_keys where id = 'rerun001'")).rows[0], { last_save_id: "save-1", last_save_hash: "body-hash" });
  await db.close();
});

test("as runout_server: no deletes, no other tables, and the constraints still refuse a bad row", async () => {
  const db = await freshDatabase();
  await db.exec("set role runout_server");
  await db.exec(`insert into public.tournaments (id, state, rev) values ('server01', '{"id":"server01"}', 1)`);
  // A null key hash is the #156 hole in another shape: the table refuses it even if server code had a bug.
  await refuses(() => db.query("insert into public.tournament_keys (id, key_hash) values ('server01', null)"), /null value in column "key_hash"/);
  await refuses(() => db.query("insert into public.tournament_keys (id, key_hash) values ('nothere1', 'h')"), /foreign key/);
  await refuses(() => db.query("insert into public.tournaments (id, state, rev) values ('server01', '{}', 1)"), /duplicate key/);
  await refuses(() => db.query("insert into public.tournaments (id, state) values ('server02', null)"), /null value in column "state"/);
  await refuses(() => db.query("delete from public.tournaments where id = 'server01'"), /permission denied/);
  await db.exec(`insert into public.tournament_keys (id, key_hash) values ('server01', 'h')`);
  // A save never changes an id or a key: the role cannot either.
  await refuses(() => db.query("update public.tournament_keys set key_hash = 'mine' where id = 'server01'"), /permission denied/);
  await refuses(() => db.query("update public.tournament_keys set id = 'server09' where id = 'server01'"), /permission denied/);
  await refuses(() => db.query("update public.tournaments set id = 'server09' where id = 'server01'"), /permission denied/);
  const saved = await db.query(`update public.tournaments set state = '{"id":"server01","n":2}', rev = 2, updated_at = now() where id = 'server01'`);
  assert.equal(saved.affectedRows, 1, "the columns a save writes can be updated");
  await refuses(() => db.query("select * from public.matches"), /permission denied/);
  await refuses(() => db.query("select * from venue.venues"), /permission denied/);
  await refuses(() => db.query(`select public.save_tournament('server03', '${KEY}', '{"id":"server03"}')`), /permission denied/);
  await db.close();
});

test("0014, as runout_server: a sign-up's rows can be written, and the tables still refuse a duplicate, a delete and a change of who or where", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('signup01', '${KEY}', '{"id":"signup01","status":"setup"}', '{"id":"signup01"}', 0)`);
  await db.query(`select public.save_tournament('signup02', '${KEY}', '{"id":"signup02","status":"setup"}', '{"id":"signup02"}', 0)`);
  await db.query(`select public.set_signup('signup01', '${KEY}', true, 16)`);
  await db.exec("set role runout_server");
  const locked = await db.query("select open, cap from public.signup_settings where event_id = 'signup01' for update");
  assert.deepEqual(locked.rows, [{ open: true, cap: 16 }], "the sign-up can lock the event's settings row");
  const { rows } = await db.query<{ id: string }>("insert into public.players (name, phone, phone_key) values ('Ann', '416-555-0101', '4165550101') returning id");
  const ann = rows[0].id;
  await db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416-555-0101', 'confirmed')", [ann]);
  // The database still refuses a second sign-up of one player for one event, and a second player with one phone.
  await refuses(() => db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416-555-0101', 'waitlisted')", [ann]), /duplicate key/);
  await refuses(() => db.query("insert into public.players (name, phone, phone_key) values ('Not Ann', '(416) 555-0101', '4165550101')"), /duplicate key/);
  await refuses(() => db.query("insert into public.registrations (event_id, player_id, name, phone, status) values ('signup01', $1, 'Ann', '416', 'paid')", [ann]), /check constraint/);
  // No deletes, no changing a player, and a registration never moves to another event, player or source.
  await refuses(() => db.query("delete from public.registrations"), /permission denied/);
  await refuses(() => db.query("delete from public.players"), /permission denied/);
  await refuses(() => db.query("update public.players set name = 'Taken'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set event_id = 'signup02'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set player_id = player_id"), /permission denied/);
  await refuses(() => db.query("update public.registrations set source = 'director'"), /permission denied/);
  await refuses(() => db.query("update public.registrations set entry_id = null"), /permission denied/);
  await refuses(() => db.query("delete from public.signup_settings"), /permission denied/);
  const back = await db.query("update public.registrations set status = 'withdrawn' where event_id = 'signup01'");
  assert.equal(back.affectedRows, 1, "a status can change, as rejoining after withdrawing needs");
  await db.close();
});

/** Columns `role` may insert into on `table`, where it has no insert on the whole table. */
async function insertableColumns(db: PGlite, role: string, table: string) {
  const { rows } = await db.query<{ col: string }>(
    `select a.attname as col from pg_attribute a
      where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped and has_column_privilege($1, a.attrelid, a.attnum, 'INSERT')
      order by 1`,
    [role, table],
  );
  return rows.map((r) => r.col);
}

test("0016, as runout_server: the sign-up settings row can be added, locked and written (open and cap), never deleted or moved, also after a re-run", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('signup01', '${KEY}', '{"id":"signup01","status":"setup"}', '{"id":"signup01"}', 0)`);
  await db.query(`select public.save_tournament('signup02', '${KEY}', '{"id":"signup02","status":"setup"}', '{"id":"signup02"}', 0)`);
  await db.query(`select public.set_signup('signup01', '${KEY}', true, 16)`);
  await db.exec("reset role");
  for (let run = 0; run < 2; run++) {
    assert.deepEqual(await insertableColumns(db, "runout_server", "public.signup_settings"), ["cap", "event_id", "open"], `run ${run + 1}`);
    await db.exec("set role runout_server");
    await db.exec("begin");
    const locked = await db.query("select open, cap from public.signup_settings where event_id = 'signup01' for update");
    assert.deepEqual(locked.rows, [{ open: run === 0, cap: run === 0 ? 16 : 8 }], `run ${run + 1}: the row can still be locked`);
    const written = await db.query("update public.signup_settings set open = false, cap = 8 where event_id = 'signup01'");
    assert.equal(written.affectedRows, 1, "open and cap can be written");
    await db.exec("commit");
    await db.query("insert into public.signup_settings (event_id, open, cap) values ('signup02', true, null) on conflict (event_id) do nothing");
    // Never the event id, never a delete, and the table's own check still holds.
    await refuses(() => db.query("update public.signup_settings set event_id = 'signup02' where event_id = 'signup01'"), /permission denied/);
    await refuses(() => db.query("delete from public.signup_settings"), /permission denied/);
    await refuses(() => db.query("update public.signup_settings set cap = 201 where event_id = 'signup01'"), /check constraint/);
    await refuses(() => db.query("insert into public.signup_settings (event_id, open) values ('nothere1', true)"), /foreign key/);
    await db.exec("reset role");
    assert.deepEqual((await db.query("select event_id, open, cap from public.signup_settings order by event_id")).rows, [
      { event_id: "signup01", open: false, cap: 8 },
      { event_id: "signup02", open: true, cap: null },
    ]);
    await db.exec(MIGRATION);
  }
  const { rows } = await db.query<{ policyname: string; cmd: string; roles: string[]; qual: string | null; with_check: string | null }>(
    "select policyname, cmd, roles::text[] as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'signup_settings' order by policyname",
  );
  assert.deepEqual(rows, [
    { policyname: "server adds sign-up settings", cmd: "INSERT", roles: ["runout_server"], qual: null, with_check: "true" },
    { policyname: "server reads sign-up settings", cmd: "SELECT", roles: ["runout_server"], qual: "true", with_check: null },
    { policyname: "server writes sign-up settings", cmd: "UPDATE", roles: ["runout_server"], qual: "true", with_check: "true" },
  ]);
  await db.close();
});

test("0016 changes nothing for the public roles: they still reach sign-up settings only through set_signup", async () => {
  const db = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query("select * from public.signup_settings"), /permission denied/);
    await refuses(() => db.query("update public.signup_settings set open = true"), /permission denied/);
  }
  await db.exec("reset role");
  await db.close();
});

test("0014 changes nothing for the public roles: they still read no contact details and write the sign-up tables only through register_player", async () => {
  const db = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query("select * from public.players"), /permission denied/);
    await refuses(() => db.query("select * from public.registrations"), /permission denied/);
    await refuses(() => db.query("insert into public.players (name, phone, phone_key) values ('x', '1', '1')"), /permission denied/);
  }
  await db.exec("reset role");
  await db.close();
});

test("the public roles can still write neither event table directly, exactly as before 0012", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await db.query(`select public.save_tournament('anonsave', '${KEY}', '{"id":"anonsave"}', '{"id":"anonsave"}', 0)`);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query(`insert into public.tournaments (id, state) values ('${role}01', '{}')`), /row-level security/);
    const update = await db.query(`update public.tournaments set state = '{"id":"anonsave","n":"taken"}' where id = 'anonsave'`);
    assert.equal(update.affectedRows, 0, `${role}: no policy lets an update through`);
    const del = await db.query(`delete from public.tournaments where id = 'anonsave'`);
    assert.equal(del.affectedRows, 0, `${role}: no policy lets a delete through`);
    await refuses(() => db.query("select * from public.tournament_keys"), /permission denied/);
    await refuses(() => db.query(`insert into public.tournament_keys (id, key_hash) values ('anonsave', 'h')`), /permission denied/);
    await refuses(() => db.query(`update public.tournament_keys set last_save_id = 'x'`), /permission denied/);
  }
  await db.exec("reset role");
  const { rows } = await db.query<{ state: object; rev: number }>("select state, rev from public.tournaments where id = 'anonsave'");
  assert.deepEqual(rows, [{ state: { id: "anonsave" }, rev: 1 }]);
  await db.close();
});

test("every table has row security on, and the public roles' write policies can only shrink", async () => {
  const db = await freshDatabase();
  const off = await db.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'venue') and c.relkind in ('r', 'p') and not c.relrowsecurity`,
  );
  assert.deepEqual(off.rows, []);
  // Policies that let anon, authenticated or everyone write. The venue ones move to the server in slices 5 to 7.
  const { rows } = await db.query<{ policy: string }>(
    `select schemaname || '.' || tablename || ' ' || policyname || ' (' || cmd || ')' as policy from pg_policies
      where cmd <> 'SELECT' and roles && array['anon', 'authenticated', 'public']::name[]
      order by 1`,
  );
  assert.deepEqual(
    rows.map((r) => r.policy),
    [
      "venue.invites invites_delete (DELETE)",
      "venue.rates rates_add (INSERT)",
      "venue.rates rates_change (UPDATE)",
      "venue.rates rates_delete (DELETE)",
      "venue.sessions sessions_change (UPDATE)",
      "venue.sessions sessions_start (INSERT)",
      "venue.staff staff_change (UPDATE)",
      "venue.staff staff_delete (DELETE)",
      "venue.tables tables_add (INSERT)",
      "venue.tables tables_change (UPDATE)",
      "venue.tables tables_delete (DELETE)",
      "venue.venues venues_change (UPDATE)",
      "venue.venues venues_delete (DELETE)",
    ],
  );
  await db.close();
});

test("0012 may run before 0007 to 0010, which are waiting in open pull requests, 0016 skips the unused 0015, and 0018 skips #229's 0017; any other gap still stops the run", () => {
  assert.deepEqual(WAITING_FOR, ["0007", "0008", "0009", "0010", "0015", "0017"]);
  const dev = ["0001_a.sql", "0002_b.sql", "0003_c.sql", "0004_d.sql", "0005_e.sql", "0006_f.sql", "0011_signup_codes.sql"];
  assert.deepEqual(migrationOrder([...dev, "0012_server_role.sql"]), [...dev, "0012_server_role.sql"]);
  assert.deepEqual(migrationOrder([...dev, "0007_g.sql", "0012_server_role.sql"]), [...dev, "0007_g.sql", "0012_server_role.sql"].sort(), "some have landed");
  assert.throws(() => migrationOrder([...dev, "0013_next.sql"]), /0012 is missing: after 0011_signup_codes\.sql comes 0013_next\.sql/);
  assert.throws(() => migrationOrder(dev.filter((f) => !f.startsWith("0011")).concat("0012_server_role.sql")), /0011 is missing/, "0011 is on dev now, so it may not be skipped");
  assert.throws(() => migrationOrder([...dev, "0012_a.sql", "0012_b.sql"]), /0012 is used twice/);
  assert.throws(() => migrationOrder([...dev, "0012_server_role.sql"], []), /0007 is missing/, "with nothing waiting, the gap is refused");
  const slices = [...dev, "0012_server_role.sql", "0013_api_limits.sql", "0014_server_signups.sql"];
  assert.deepEqual(migrationOrder([...slices, "0016_server_signup_admin.sql"]), [...slices, "0016_server_signup_admin.sql"], "0015 is unused (#137 moved to 0011)");
  assert.throws(() => migrationOrder([...slices, "0017_next.sql"]), /0016 is missing/, "only the numbers given out may be skipped");
  const withAdmin = [...slices, "0016_server_signup_admin.sql"];
  assert.deepEqual(migrationOrder([...withAdmin, "0018_server_signup_codes.sql"]), [...withAdmin, "0018_server_signup_codes.sql"], "0017 is #229's, still open");
  assert.deepEqual(
    migrationOrder([...withAdmin, "0017_server_venue_access.sql", "0018_server_signup_codes.sql"]),
    [...withAdmin, "0017_server_venue_access.sql", "0018_server_signup_codes.sql"],
    "and once #229 lands",
  );
  assert.throws(() => migrationOrder([...withAdmin, "0018_server_signup_codes.sql", "0019_next.sql", "0019_other.sql"]), /0019 is used twice/);
});
