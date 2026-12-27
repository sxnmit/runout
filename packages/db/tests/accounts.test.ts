// Migration 0100 (accounts) on PGlite, with Supabase's default grants: who can
// read and write accounts, roles, links, consents and the audit log, and what
// each server function does, its guards included. The rules the server checks
// first are in packages/domain/tests/accounts.test.ts; the routes over these
// functions in packages/api/tests/accounts-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, migrationOrder } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const CODE = "0123456789abcdef0123456789abcdef";
const OTHER_CODE = "fedcba9876543210fedcba9876543210";
const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
  { kind: "marketing", version: "v1", granted: false },
]);

async function database() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  // One event with two sign-ups that each have a private code.
  await db.exec(`
    insert into public.tournaments (id, state) values ('ev1', '{"name":"Friday 9-ball"}');
    insert into public.players (id, name, phone, phone_key, email) values
      ('11111111-1111-4111-8111-111111111111', 'Ann Lee', '416 555 0101', '4165550101', 'ann@example.com'),
      ('22222222-2222-4222-8222-222222222222', 'Bob Ray', '416 555 0102', '4165550102', null);
    insert into public.registrations (id, event_id, player_id, name, phone, status) values
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ev1', '11111111-1111-4111-8111-111111111111', 'Ann Lee', '416 555 0101', 'confirmed'),
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ev1', '22222222-2222-4222-8222-222222222222', 'Bob Ray', '416 555 0102', 'confirmed');
    insert into public.signup_codes (registration_id, code_hash) values
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '${createHash("sha256").update(CODE).digest("hex")}'),
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '${createHash("sha256").update(OTHER_CODE).digest("hex")}');
  `);
  return db;
}

/** Runs as the server's role, the way the store does. */
async function asServer<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

/** Acts as a signed-in user through the app's public key, or as anon when null. */
async function as(db: PGlite, user: string | null) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
}

async function asOwner(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r;
const server = <T>(db: PGlite, sql: string, params: unknown[] = []) => asServer(db, () => one<T>(db, sql, params));
const create = (db: PGlite, user: string, name: string) =>
  server<boolean>(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [user, name, CONSENTS]);
const audit = async (db: PGlite) => {
  await asOwner(db);
  return (await db.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>("select action, actor, subject, detail from public.audit_log order by id")).rows;
};
const makeAdmin = (db: PGlite, user: string) => db.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [user]);

test("migration numbers: area blocks from 0100, no gaps inside a block", () => {
  assert.deepEqual(migrationOrder(["0001_a.sql", "0002_b.sql", "0100_c.sql", "0101_d.sql", "0120_e.sql"], []).length, 5);
  assert.throws(() => migrationOrder(["0001_a.sql", "0101_d.sql"], []), /0100 is missing/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0100_c.sql", "0102_d.sql"], []), /0101 is missing/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0121_x.sql"], []), /0120 is missing/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0100_c.sql", "0100_d.sql"], []), /0100 is used twice/);
  assert.throws(() => migrationOrder(["0001_a.sql", "0003_c.sql"], []), /0002 is missing/);
  assert.deepEqual(migrationOrder(["0001_a.sql", "0140_r.sql", "0141_s.sql"], []), ["0001_a.sql", "0140_r.sql", "0141_s.sql"]);
});

test("anon and other users read nothing; a user reads only their own rows and writes none", async () => {
  const db = await database();
  assert.equal(await create(db, ANN, "Ann"), true);
  assert.equal(await create(db, BOB, "Bob"), true);
  await asOwner(db);
  await makeAdmin(db, BOB);

  await as(db, null);
  for (const table of ["accounts", "account_roles", "account_players", "account_consents", "audit_log", "account_deletions"]) {
    await assert.rejects(db.query(`select * from public.${table}`), /permission denied/, `anon ${table}`);
  }
  await as(db, ANN);
  assert.deepEqual((await db.query<{ display_name: string }>("select display_name from public.accounts")).rows.map((r) => r.display_name), ["Ann"]);
  assert.equal((await db.query("select * from public.account_roles")).rows.length, 0, "Bob's admin role is not Ann's to see");
  assert.equal((await db.query("select * from public.account_consents")).rows.length, 3);
  await assert.rejects(db.query("select * from public.audit_log"), /permission denied/);
  await assert.rejects(db.query("update public.accounts set display_name = 'X'"), /permission denied/);
  await assert.rejects(db.query(`insert into public.account_roles (user_id, role) values ('${ANN}', 'admin')`), /permission denied/);
  await assert.rejects(db.query(`insert into public.account_consents (user_id, kind, version, granted) values ('${ANN}', 'terms', 'v', true)`), /permission denied/);
  await assert.rejects(db.query("delete from public.accounts"), /permission denied/);
  await as(db, BOB);
  assert.deepEqual((await db.query<{ role: string }>("select role from public.account_roles")).rows.map((r) => r.role), ["admin"]);

  // No public caller may run the server's functions.
  for (const who of [null, ANN]) {
    await as(db, who);
    await assert.rejects(db.query("select public.server_account_get($1)", [ANN]), /permission denied/);
    await assert.rejects(db.query("select public.server_account_delete($1)", [ANN]), /permission denied/);
    await assert.rejects(db.query("select public.server_account_set_role($1, $1, 'admin', true)", [ANN]), /permission denied/);
    await assert.rejects(db.query("select public.account_audit($1, $1, 'account.created')", [ANN]), /permission denied/);
  }
  // The server's role reaches the tables only through the functions.
  await asServer(db, async () => {
    await assert.rejects(db.query("select * from public.accounts"), /permission denied/);
    await assert.rejects(db.query("select * from public.audit_log"), /permission denied/);
    await assert.rejects(db.query("select public.account_audit($1, $1, 'account.created')", [ANN]), /permission denied/);
  });
  await db.close();
});

test("create: once, with consent records and an audit entry; no auth user is a foreign key error", async () => {
  const db = await database();
  assert.equal(await create(db, ANN, "Ann"), true);
  assert.equal(await create(db, ANN, "Someone else"), false);
  const got = await server<Record<string, unknown>>(db, "select public.server_account_get($1) as r", [ANN]);
  assert.equal(got.displayName, "Ann");
  assert.deepEqual(got.roles, []);
  assert.equal((got.consents as unknown[]).length, 3);
  assert.equal(got.admins, 0);
  assert.equal(await server(db, "select public.server_account_get($1) as r", [BOB]), null);
  await assert.rejects(
    server(db, "select public.server_account_create($1, 'Ghost', $2::jsonb) as r", ["00000000-0000-4000-8000-000000000999", CONSENTS]),
    (e: { code?: string }) => e.code === "23503",
  );
  await assert.rejects(server(db, "select public.server_account_create($1, '', $2::jsonb) as r", [BOB, CONSENTS]), /check/);
  const log = await audit(db);
  assert.deepEqual(log.map((e) => e.action), ["account.created"]);
  assert.equal(JSON.stringify(log[0].detail).includes("Ann"), false, "no name in the audit log");
  await db.close();
});

test("update and consent: audited, refused without an account, terms can't be withdrawn", async () => {
  const db = await database();
  assert.equal(await server(db, "select public.server_account_update($1, 'X') as r", [ANN]), false);
  await create(db, ANN, "Ann");
  assert.equal(await server(db, "select public.server_account_update($1, 'Ann Lee') as r", [ANN]), true);
  assert.equal(await server(db, "select public.server_account_consent($1, 'marketing', 'v1', true) as r", [ANN]), true);
  assert.equal(await server(db, "select public.server_account_consent($1, 'marketing', 'v1', false) as r", [BOB]), false);
  await assert.rejects(server(db, "select public.server_account_consent($1, 'terms', 'v1', false) as r", [ANN]), (e: { code?: string }) => e.code === "23514");
  await assert.rejects(server(db, "select public.server_account_consent($1, 'cookies', 'v1', true) as r", [ANN]), /check/);
  const got = await server<{ displayName: string; consents: { kind: string; granted: boolean }[] }>(db, "select public.server_account_get($1) as r", [ANN]);
  assert.equal(got.displayName, "Ann Lee");
  assert.deepEqual(got.consents.at(-1), { ...got.consents.at(-1), kind: "marketing", granted: true });
  const log = await audit(db);
  assert.deepEqual(log.map((e) => e.action), ["account.created", "account.updated", "consent.changed"]);
  assert.deepEqual(log[2].detail, { kind: "marketing", version: "v1", granted: true });
  await db.close();
});

test("link a player by a sign-up's private code: linked, already, taken, not found, unlink", async () => {
  const db = await database();
  const link = (user: string, code: string, event = "ev1") =>
    server<{ status: string; playerId?: string; name?: string }>(db, "select public.server_account_link_player($1, $2, $3) as r", [user, event, code]);
  assert.deepEqual(await link(ANN, CODE), { status: "no-account" });
  await create(db, ANN, "Ann");
  await create(db, BOB, "Bob");
  assert.deepEqual(await link(ANN, CODE), { status: "linked", playerId: "11111111-1111-4111-8111-111111111111", name: "Ann Lee" });
  assert.equal((await link(ANN, CODE)).status, "already");
  assert.deepEqual(await link(BOB, CODE), { status: "taken" });
  assert.deepEqual(await link(BOB, CODE, "other-event"), { status: "not-found" });
  assert.deepEqual(await link(BOB, "not-a-code"), { status: "not-found" });
  assert.equal((await link(BOB, OTHER_CODE)).status, "linked");
  const got = await server<{ players: { name: string }[] }>(db, "select public.server_account_get($1) as r", [ANN]);
  assert.deepEqual(got.players.map((p) => p.name), ["Ann Lee"]);
  assert.equal(await server(db, "select public.server_account_unlink_player($1, $2) as r", [BOB, "11111111-1111-4111-8111-111111111111"]), false, "not Bob's link");
  assert.equal(await server(db, "select public.server_account_unlink_player($1, $2) as r", [ANN, "11111111-1111-4111-8111-111111111111"]), true);
  assert.equal((await link(BOB, CODE)).status, "linked", "free to link once unlinked");
  await asOwner(db);
  assert.equal((await db.query("select * from public.players")).rows.length, 2, "player records stay");
  const log = await audit(db);
  assert.deepEqual(log.map((e) => e.action).filter((a) => a.startsWith("player.")), ["player.linked", "player.linked", "player.unlinked", "player.linked"]);
  await db.close();
});

test("export: the account, consents, linked players with their sign-ups, and the audit trail", async () => {
  const db = await database();
  assert.equal(await server(db, "select public.server_account_export($1) as r", ["00000000-0000-4000-8000-000000000999"]), null);
  await create(db, ANN, "Ann");
  await server(db, "select public.server_account_link_player($1, 'ev1', $2) as r", [ANN, CODE]);
  const doc = await server<Record<string, unknown> & { players: { signups: { event: string; phone: string }[] }[]; audit: { action: string }[] }>(
    db,
    "select public.server_account_export($1) as r",
    [ANN],
  );
  assert.equal(doc.format, "runout-account-export/2");
  assert.deepEqual(doc.account && Object.keys(doc.account as object).sort(), ["createdAt", "displayName", "updatedAt"]);
  assert.equal((doc.consents as unknown[]).length, 3);
  assert.equal(doc.players[0].signups[0].event, "Friday 9-ball");
  assert.equal(doc.players[0].signups[0].phone, "416 555 0101");
  assert.deepEqual(doc.audit.map((e) => e.action), ["account.created", "player.linked"]);
  assert.equal(JSON.stringify(doc).includes("Bob Ray"), false, "nobody else's data");
  // An auth user with no profile can still export (what there is).
  const bare = await server<Record<string, unknown>>(db, "select public.server_account_export($1) as r", [BOB]);
  assert.equal(bare.account, null);
  assert.deepEqual((await audit(db)).map((e) => e.action).slice(-2), ["account.exported", "account.exported"]);
  await db.close();
});

test("delete: profile, links, consents and the auth user go; players stay; the audit entry stays", async () => {
  const db = await database();
  await create(db, ANN, "Ann");
  await server(db, "select public.server_account_link_player($1, 'ev1', $2) as r", [ANN, CODE]);
  assert.equal(await server(db, "select public.server_account_delete($1) as r", [ANN]), "deleted");
  await asOwner(db);
  for (const [table, where] of [["accounts", "user_id"], ["account_players", "user_id"], ["account_consents", "user_id"], ["account_roles", "user_id"]]) {
    assert.equal((await db.query(`select 1 from public.${table} where ${where} = $1`, [ANN])).rows.length, 0, table);
  }
  assert.equal((await db.query("select 1 from auth.users where id = $1", [ANN])).rows.length, 0, "auth user gone");
  assert.equal((await db.query("select 1 from public.players")).rows.length, 2);
  const log = await audit(db);
  assert.equal(log.at(-1)?.action, "account.deleted");
  assert.deepEqual(log.at(-1)?.detail, { players: ["11111111-1111-4111-8111-111111111111"] });
  // A user who signed up but never made a profile can delete too.
  assert.equal(await server(db, "select public.server_account_delete($1) as r", [CAL]), "deleted");
  await db.close();
});

test("roles: admins only, audited, the last admin is kept (by the function and the trigger)", async () => {
  const db = await database();
  await create(db, ANN, "Ann");
  await create(db, BOB, "Bob");
  const setRole = (actor: string, target: string, role: string, grant: boolean) =>
    server<{ status: string }>(db, "select public.server_account_set_role($1, $2, $3, $4) as r", [actor, target, role, grant]);
  await assert.rejects(setRole(ANN, ANN, "admin", true), (e: { code?: string }) => e.code === "42501");
  await asOwner(db);
  await makeAdmin(db, ANN);
  assert.deepEqual(await setRole(ANN, BOB, "director", true), { status: "changed" });
  assert.deepEqual(await setRole(ANN, BOB, "director", true), { status: "unchanged" });
  assert.deepEqual(await setRole(ANN, CAL, "director", true), { status: "no-account" });
  await assert.rejects(setRole(ANN, BOB, "player", true), /check/);
  assert.deepEqual(await setRole(ANN, ANN, "admin", false), { status: "last-admin" });
  assert.equal(await server(db, "select public.server_account_delete($1) as r", [ANN]), "last-admin");
  await asOwner(db);
  await assert.rejects(db.query("delete from public.account_roles where role = 'admin'"), /at least one admin/);
  await assert.rejects(db.query("delete from auth.users where id = $1", [ANN]), /at least one admin/);
  assert.deepEqual(await setRole(ANN, BOB, "admin", true), { status: "changed" });
  assert.deepEqual(await setRole(BOB, ANN, "admin", false), { status: "changed" });
  await assert.rejects(setRole(ANN, BOB, "director", false), (e: { code?: string }) => e.code === "42501", "no longer an admin");
  const log = await audit(db);
  assert.deepEqual(
    log.filter((e) => e.action.startsWith("role.")).map((e) => [e.action, e.detail.role]),
    [["role.granted", "director"], ["role.granted", "admin"], ["role.revoked", "admin"]],
  );
  await db.close();
});

test("audit read and purge: admins only; purge keeps newer entries and records itself", async () => {
  const db = await database();
  await create(db, ANN, "Ann");
  await create(db, BOB, "Bob");
  await assert.rejects(server(db, "select public.server_audit_read($1, 10) as r", [ANN]), (e: { code?: string }) => e.code === "42501");
  await assert.rejects(server(db, "select public.server_audit_purge($1, now()) as r", [ANN]), (e: { code?: string }) => e.code === "42501");
  await asOwner(db);
  await makeAdmin(db, ANN);
  await db.query("update public.audit_log set at = now() - interval '3 years' where subject = $1", [BOB]);
  const page = await server<{ id: number; action: string }[]>(db, "select public.server_audit_read($1, 1) as r", [ANN]);
  assert.equal(page.length, 1);
  const older = await server<unknown[]>(db, "select public.server_audit_read($1, 10, $2) as r", [ANN, page[0].id]);
  assert.equal(older.length, 1);
  assert.equal(await server(db, "select public.server_audit_purge($1, now() - interval '2 years') as r", [ANN]), 1);
  assert.equal(await server(db, "select public.server_audit_purge(null, now() - interval '2 years') as r"), 0, "the retention job runs with no actor");
  const log = await audit(db);
  assert.deepEqual(log.map((e) => e.action), ["account.created", "audit.purged", "audit.purged"]);
  await db.close();
});

test("retention empties account_deletions: retried, done rows leave, unfinished ones leave after the queue's period with an audit entry", async () => {
  const { RETENTION_DAYS, AUDIT_ACTIONS } = await import("@runout/domain/accounts");
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../supabase/migrations/0100_accounts.sql", import.meta.url), "utf8");
  assert.match(sql, new RegExp(`interval '${RETENTION_DAYS.deletionQueue} days'`));
  for (const action of AUDIT_ACTIONS) assert.ok(sql.includes(`'${action}'`), `0100's audit_log check allows ${action}`);
  const db = await database();
  await asOwner(db);
  // BOB's auth user can't be removed here (as on a database whose owner may not delete auth
  // users); CAL's can now; a third row's auth user is already gone.
  await db.exec(`
    create function public.test_block_bob() returns trigger language plpgsql as $$
    begin
      if old.id = '${BOB}' then raise exception 'not allowed' using errcode = '42501'; end if;
      return old;
    end $$;
    create trigger test_block_bob before delete on auth.users for each row execute function public.test_block_bob();
  `);
  await db.query(
    "insert into public.account_deletions (user_id, requested_at) values ($1, now() - interval '1 day'), ($2, now() - interval '40 days'), ($3, now())",
    [CAL, BOB, "00000000-0000-4000-8000-0000000000d4"],
  );
  assert.equal(await server(db, "select public.server_audit_purge(null, now() - interval '2 years') as r"), 0);
  await asOwner(db);
  assert.equal((await db.query("select 1 from public.account_deletions")).rows.length, 0, "queue empty");
  assert.equal((await db.query("select 1 from auth.users where id = $1", [CAL])).rows.length, 0, "CAL's auth user removed on retry");
  const log = await audit(db);
  assert.deepEqual(log.map((e) => [e.action, e.subject]), [["account.deletion_unfinished", BOB], ["audit.purged", null]]);
  assert.deepEqual(log[1].detail, { before: log[1].detail.before, count: 0, deletionsDone: 2, deletionsDropped: 1, deletionsFailed: 0 });
  // A recent row that still can't be finished waits for the next run.
  await db.query("insert into public.account_deletions (user_id) values ($1)", [BOB]);
  await server(db, "select public.server_audit_purge(null, now() - interval '2 years') as r");
  await asOwner(db);
  assert.equal((await db.query("select 1 from public.account_deletions")).rows.length, 1, "BOB waits");
  await db.close();
});

test("the store's accounts calls, as runout_server over PGlite", async () => {
  const { pgliteStore } = await import("../src/local.ts");
  const db = await database();
  const accounts = pgliteStore(db).accounts!;
  const consents = JSON.parse(CONSENTS) as { kind: string; version: string; granted: boolean }[];
  assert.equal(await accounts.get(ANN), null);
  assert.equal(await accounts.create(ANN, "Ann", consents), true);
  assert.equal(await accounts.create(ANN, "Ann", consents), false);
  assert.equal(await accounts.create("00000000-0000-4000-8000-000000000999", "Ghost", consents), "no-user");
  const got = await accounts.get(ANN);
  assert.equal(got?.displayName, "Ann");
  assert.equal(got?.consents.length, 3);
  assert.equal(typeof got?.createdAt, "string");
  assert.equal(await accounts.update(ANN, "Ann Lee"), true);
  assert.equal(await accounts.consent(ANN, "marketing", "v1", true), true);
  assert.deepEqual(await accounts.linkPlayer(ANN, "ev1", CODE), { status: "linked", playerId: "11111111-1111-4111-8111-111111111111", name: "Ann Lee" });
  assert.equal(await accounts.unlinkPlayer(ANN, "11111111-1111-4111-8111-111111111111"), true);
  const doc = await accounts.exportData(ANN);
  assert.equal(doc?.format, "runout-account-export/2");
  await asOwner(db);
  await makeAdmin(db, ANN);
  assert.equal(await accounts.setRole(ANN, ANN, "director", true), "changed");
  const entries = await accounts.readAudit(ANN, 5, null);
  assert.equal(entries[0].action, "role.granted");
  assert.equal(typeof entries[0].id, "number");
  assert.equal(await accounts.purgeAudit(null, new Date(Date.now() - 1000 * 86400)), 0);
  assert.equal(await accounts.delete(ANN), "last-admin");
  await db.close();
});

test("0101: the retention job uses the domain's audit log period, and is skipped without pg_cron", async () => {
  const { readFileSync } = await import("node:fs");
  const { RETENTION_DAYS } = await import("@runout/domain/accounts");
  const sql = readFileSync(new URL("../supabase/migrations/0101_accounts_retention.sql", import.meta.url), "utf8");
  assert.match(sql, new RegExp(`interval '${RETENTION_DAYS.auditLog} days'`));
  const db = await database();
  assert.equal((await db.query("select 1 from pg_extension where extname = 'pg_cron'")).rows.length, 0, "PGlite has no pg_cron, and the migrations still ran");
  await db.close();
});
