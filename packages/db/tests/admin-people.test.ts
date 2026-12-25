// Migration 0229 (admin screens) on PGlite: finding an account by exact email
// or part of a name, and the audit log filtered by action and account with
// display names. Admins only, as runout_server only; the reply never holds an
// email. The routes over these are in packages/api/tests/admin-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const DEE = "00000000-0000-4000-8000-0000000000d4";
const GHOST = "00000000-0000-4000-8000-0000000000ff";
const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
]);

async function database() {
  const db = await freshDatabase();
  // A stand-in auth.users has no email column; Supabase's has one.
  await db.exec("alter table auth.users add column if not exists email text");
  await db.query("insert into auth.users (id, email) values ($1, 'ann@example.com'), ($2, 'Bob.Ray@Example.com'), ($3, 'cal@example.com'), ($4, 'dee@example.com')", [ANN, BOB, CAL, DEE]);
  for (const [id, name] of [
    [ANN, "Ann Lee"],
    [BOB, "Bob Ray"],
    [CAL, "Cal 100%_Sure"],
    [DEE, "Lee"],
  ]) {
    await server(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [id, name, CONSENTS]);
  }
  await db.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [ANN]);
  return db;
}

async function server<T>(db: PGlite, sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;
  } finally {
    await db.exec("reset role");
  }
}

type Found = { userId: string; displayName: string; roles: string[]; matchedBy: string };
const find = (db: PGlite, actor: string, q: string | null) => server<Found[]>(db, "select public.server_admin_find_accounts($1, $2) as r", [actor, q]);

test("find: admins only; exact email in any case, never a prefix; part of a name; no email in the reply", async () => {
  const db = await database();
  await assert.rejects(find(db, BOB, "Ann"), (e: { code?: string }) => e.code === "42501", "not an admin");
  await assert.rejects(find(db, GHOST, "Ann"), (e: { code?: string }) => e.code === "42501", "no account at all");

  const byEmail = await find(db, ANN, "  bob.ray@example.COM ");
  assert.deepEqual(
    byEmail.map((a) => [a.userId, a.displayName, a.roles, a.matchedBy]),
    [[BOB, "Bob Ray", [], "email"]],
  );
  assert.deepEqual(await find(db, ANN, "bob.ray@"), [], "a part of an email finds nobody");
  assert.deepEqual(await find(db, ANN, "@example.com"), [], "nor does a domain");

  const byName = await find(db, ANN, "ann");
  assert.deepEqual(byName.map((a) => [a.displayName, a.roles, a.matchedBy]), [["Ann Lee", ["admin"], "name"]]);
  assert.deepEqual((await find(db, ANN, "LEE")).map((a) => a.displayName), ["Lee", "Ann Lee"], "an exact name comes first, then by name");
  assert.deepEqual((await find(db, ANN, "100%_")).map((a) => a.displayName), ["Cal 100%_Sure"], "% and _ are letters, not wildcards");
  assert.deepEqual(await find(db, ANN, "%"), [], "one character is too short");
  assert.deepEqual(await find(db, ANN, "__"), [], "and _ matches only itself");
  assert.deepEqual(await find(db, ANN, null), []);

  const text = JSON.stringify([...byEmail, ...byName]);
  assert.equal(text.includes("@"), false, "no email comes back");
  await db.close();
});

type Page = { entries: { id: number; action: string; actor: string | null; subject: string | null; actorName: string | null; subjectName: string | null }[]; actions: string[] };
const page = (db: PGlite, actor: string, limit: number, before: number | null, action: string | null, account: string | null) =>
  server<Page>(db, "select public.server_admin_audit_page($1, $2, $3, $4, $5) as r", [actor, limit, before, action, account]);

test("audit page: admins only, newest first, paged, filtered by action and by account, with names", async () => {
  const db = await database();
  await assert.rejects(page(db, BOB, 10, null, null, null), (e: { code?: string }) => e.code === "42501");
  await server(db, "select public.server_account_set_role($1, $2, 'director', true) as r", [ANN, BOB]);
  await server(db, "select public.server_account_set_role($1, $2, 'venue_staff', true) as r", [ANN, CAL]);
  await server(db, "select public.server_account_set_role($1, $2, 'director', false) as r", [ANN, BOB]);

  const all = await page(db, ANN, 50, null, null, null);
  assert.deepEqual(all.entries.map((e) => e.action), ["role.revoked", "role.granted", "role.granted", "account.created", "account.created", "account.created", "account.created"]);
  assert.deepEqual(all.actions, ["account.created", "role.granted", "role.revoked"]);
  assert.deepEqual([all.entries[0].actorName, all.entries[0].subjectName], ["Ann Lee", "Bob Ray"]);

  const first = await page(db, ANN, 2, null, null, null);
  const next = await page(db, ANN, 2, first.entries[1].id, null, null);
  assert.deepEqual(next.entries.map((e) => e.id), all.entries.slice(2, 4).map((e) => e.id), "the next page starts after the last one shown");

  const granted = await page(db, ANN, 50, null, "role.granted", null);
  assert.deepEqual(granted.entries.map((e) => e.subject), [CAL, BOB]);
  assert.deepEqual(granted.actions, all.actions, "the action list doesn't shrink with the filter");
  const bobs = await page(db, ANN, 50, null, null, BOB);
  assert.deepEqual(bobs.entries.map((e) => e.action), ["role.revoked", "role.granted", "account.created"], "done to Bob, or by Bob");
  const anns = await page(db, ANN, 50, null, null, ANN);
  assert.equal(anns.entries.length, 4, "Ann's own account and the three changes she made");
  const both = await page(db, ANN, 50, null, "role.granted", BOB);
  assert.deepEqual(both.entries.map((e) => e.action), ["role.granted"]);
  assert.deepEqual((await page(db, ANN, 50, null, "nothing.here", null)).entries, []);

  // A deleted account keeps its log entries as bare ids; the name is gone with it.
  await server(db, "select public.server_account_delete($1) as r", [CAL]);
  const after = await page(db, ANN, 50, null, "role.granted", CAL);
  assert.equal(after.entries[0].subject, CAL);
  assert.equal(after.entries[0].subjectName, null);
  assert.equal(after.entries[0].actorName, "Ann Lee");
  await db.close();
});

test("the store: findAccounts and auditPage read 0229's functions into plain rows", async () => {
  const db = await database();
  const accounts = pgliteStore(db).accounts!;
  const found = await accounts.findAccounts(ANN, "BOB.RAY@example.com");
  assert.deepEqual(found.map((a) => ({ ...a, createdAt: typeof a.createdAt })), [{ userId: BOB, displayName: "Bob Ray", createdAt: "string", roles: [], matchedBy: "email" }]);
  assert.equal(await accounts.setRole(ANN, BOB, "director", true), "changed");
  const got = await accounts.auditPage(ANN, 10, null, { action: "role.granted", account: null });
  assert.equal(got.entries.length, 1);
  assert.equal(typeof got.entries[0].id, "number");
  assert.deepEqual([got.entries[0].actorName, got.entries[0].subjectName, got.entries[0].detail], ["Ann Lee", "Bob Ray", { role: "director" }]);
  assert.ok(got.actions.includes("role.granted"));
  await db.close();
});

test("0229's functions are runout_server's alone, and its row helper is no one's", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query("select public.server_admin_find_accounts($1, 'Ann')", [ANN]), /permission denied/, role);
    await assert.rejects(db.query("select public.server_admin_audit_page($1, 10, null, null, null)", [ANN]), /permission denied/, role);
  }
  await db.exec("reset role; set role runout_server");
  await assert.rejects(db.query("select public.admin_account_json($1, 'x', now(), 'name')", [ANN]), /permission denied/);
  await db.exec("reset role");
  await db.close();
});

const idN = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("find: at most 25 accounts for one search, an exact name first even past the 25th", async () => {
  const db = await database();
  // 27 names that hold "racker", then one that is exactly it, made last.
  const names = [...Array.from({ length: 27 }, (_, i) => `Racker ${String(i + 1).padStart(2, "0")}`), "racker"];
  for (const [i, name] of names.entries()) {
    await db.query("insert into auth.users (id) values ($1)", [idN(500 + i)]);
    await server(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [idN(500 + i), name, CONSENTS]);
  }
  const got = await find(db, ANN, "RACKER");
  assert.equal(got.length, 25, "the search's only cap: 25 of the 28 that match");
  assert.deepEqual(
    got.map((a) => a.displayName),
    ["racker", ...names.slice(0, 24)],
    "the exact name, then the rest by name",
  );
  await db.close();
});

test("find: a search is 2 to 200 characters in the database too, whatever the server sends", async () => {
  const db = await database();
  const at200 = `${"b".repeat(188)}@example.com`;
  const at201 = `${"c".repeat(189)}@example.com`;
  assert.equal(at200.length, 200);
  assert.equal(at201.length, 201);
  await db.query("insert into auth.users (id, email) values ($1, $2), ($3, $4)", [idN(900), at200, idN(901), at201]);
  await server(db, "select public.server_account_create($1, 'Long Mail', $2::jsonb) as r", [idN(900), CONSENTS]);
  await server(db, "select public.server_account_create($1, 'Longer Mail', $2::jsonb) as r", [idN(901), CONSENTS]);
  assert.deepEqual((await find(db, ANN, at200)).map((a) => a.displayName), ["Long Mail"], "200 characters is the longest");
  assert.deepEqual(await find(db, ANN, at201), [], "201 finds nobody, even an exact email");
  assert.deepEqual((await find(db, ANN, ` ${at200} `)).map((a) => a.displayName), ["Long Mail"], "spaces round it don't count");
  assert.deepEqual(await find(db, ANN, "B"), [], "one letter finds nobody, though Bob Ray holds it");
  assert.deepEqual((await find(db, ANN, "Bo")).map((a) => a.displayName), ["Bob Ray"], "two letters do");
  await db.close();
});

test("audit page: the database clamps the page to 1 to 200 entries, 50 when none is asked", async () => {
  const db = await database();
  await db.query(
    "insert into public.audit_log (actor, subject, action, detail) select $1::uuid, $1::uuid, 'account.updated', '{}'::jsonb from generate_series(1, 205)",
    [BOB],
  );
  const total = (await page(db, ANN, 200, null, null, null)).entries.length;
  assert.equal(total, 200, "200 is the most");
  assert.equal((await page(db, ANN, 500, null, null, null)).entries.length, 200, "a bigger ask still gets 200");
  assert.equal((await page(db, ANN, 0, null, null, null)).entries.length, 1, "0 gets the one newest, never an empty page");
  assert.equal((await page(db, ANN, -5, null, null, null)).entries.length, 1, "nor does a negative");
  assert.equal((await server<Page>(db, "select public.server_admin_audit_page($1, null, null, null, null) as r", [ANN])).entries.length, 50, "no limit: 50");
  await db.close();
});
