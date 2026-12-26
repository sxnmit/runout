// Migration 0233 (changing the sign-in email) on PGlite: reading the sign-in email and a
// waiting change, the spaced and audited start of a request, and cancel, which clears
// Supabase Auth's email change fields. auth.users here gets the columns Supabase Auth has,
// so the functions run against the same shape; one test leaves them out to show cancel
// answers not-allowed and changes nothing where it can't touch them. No email is sent
// anywhere: Supabase Auth does that, and the server's call to it is tested with a stand-in
// in packages/api/tests/account-email-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const GHOST = "00000000-0000-4000-8000-0000000000ff";
const SQL_0233 = readFileSync(new URL("../supabase/migrations/0233_account_email_change.sql", import.meta.url), "utf8");

/** Supabase Auth's email columns and its one-time tokens table, as on a real project. */
const SUPABASE_AUTH_COLUMNS = `
  alter table auth.users add column email varchar(255), add column email_change varchar(255) default '',
    add column email_change_token_new varchar(255) default '', add column email_change_token_current varchar(255) default '',
    add column email_change_confirm_status smallint default 0, add column email_change_sent_at timestamptz;
  create type auth.one_time_token_type as enum ('confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change_token_current');
  create table auth.one_time_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    token_type auth.one_time_token_type not null,
    token_hash text not null
  );
`;

async function database(columns = true) {
  const db = await freshDatabase();
  if (columns) await db.exec(SUPABASE_AUTH_COLUMNS);
  await db.query(`insert into auth.users (id) values ($1), ($2)`, [ANN, BOB]);
  if (columns) await db.query(`update auth.users set email = 'ann@example.com' where id = $1`, [ANN]);
  await db.query(`insert into public.accounts (user_id, display_name) values ($1, 'Ann')`, [ANN]);
  return db;
}

async function server<T>(db: PGlite, text: string, params: unknown[] = []): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    const { rows } = await db.query<{ r: T }>(text, params);
    return rows[0]?.r as T;
  } finally {
    await db.exec("reset role");
  }
}

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const get = async (db: PGlite, user: string) => json<{ email: string | null; pending: string | null; sentAt: string | null } | null>(await server(db, "select public.server_account_email_get($1::uuid) as r", [user]));
const begin = async (db: PGlite, user: string, spacing = 120) => json<{ status: string; retryAfter?: number }>(await server(db, "select public.server_account_email_begin($1::uuid, $2::integer) as r", [user, spacing]));
const cancel = (db: PGlite, user: string) => server<string>(db, "select public.server_account_email_cancel($1::uuid) as r", [user]);
const audit = async (db: PGlite) =>
  (await db.query<{ actor: string; subject: string; action: string; detail: unknown }>("select actor, subject, action, detail from public.audit_log order by id")).rows;

/** Supabase Auth's state after it sent a change to `to` at `at`. */
async function waiting(db: PGlite, user: string, to: string, at = "now()") {
  await db.query(
    `update auth.users set email_change = $2, email_change_token_new = 'hash-new', email_change_token_current = 'hash-current',
       email_change_confirm_status = 0, email_change_sent_at = ${at} where id = $1`,
    [user, to],
  );
  await db.query(
    `insert into auth.one_time_tokens (user_id, token_type, token_hash) values ($1, 'email_change_token_new', 'hash-new'),
       ($1, 'email_change_token_current', 'hash-current'), ($1, 'recovery_token', 'hash-recovery')`,
    [user],
  );
}

/** Everything Supabase Auth holds about a person's email change, and their one-time tokens. */
async function authState(db: PGlite, user: string) {
  const { rows } = await db.query<Record<string, unknown>>(
    "select email, email_change, email_change_token_new, email_change_token_current, email_change_confirm_status, email_change_sent_at from auth.users where id = $1",
    [user],
  );
  const tokens = await db.query<{ token_type: string }>("select token_type::text from auth.one_time_tokens where user_id = $1 order by token_type::text", [user]);
  return { user: rows[0], tokens: tokens.rows.map((t) => t.token_type) };
}

test("0233 widens the audit check with its two actions and keeps every action already allowed, whatever added it; also on a re-run", async () => {
  const db = await database();
  const allowed = async () => {
    const { rows } = await db.query<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'audit_log_action_check'");
    return [...rows[0].def.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  };
  const first = await allowed();
  for (const a of ["account.created", "account.deleted", "audit.purged", "venue.invited", "venue.profile_unlinked", "account.email_change_requested", "account.email_change_cancelled"]) {
    assert.ok(first.includes(a), `allows ${a}`);
  }
  assert.equal(new Set(first).size, first.length, "no action twice");
  // Another block's migration landed first and added an action: 0233 run again keeps it.
  await db.exec(`alter table public.audit_log drop constraint audit_log_action_check;
    alter table public.audit_log add constraint audit_log_action_check check (action in (${first.map((a) => `'${a}'`).join(", ")}, 'other.added_first'));`);
  await db.exec(SQL_0233);
  await db.exec(SQL_0233);
  assert.deepEqual(await allowed(), [...first, "other.added_first"].sort());
  await assert.rejects(db.query("insert into public.audit_log (action) values ('account.email_changed_somehow')"), /audit_log_action_check/);
  await db.close();
});

test("server_account_email_get reads the sign-in email and a waiting change from auth.users; null without an auth user", async () => {
  const db = await database();
  assert.equal(await get(db, GHOST), null);
  assert.deepEqual(await get(db, ANN), { email: "ann@example.com", pending: null, sentAt: null });
  await waiting(db, ANN, "ann.new@example.com", "'2026-12-25T10:00:00Z'");
  const got = await get(db, ANN);
  assert.equal(got?.pending, "ann.new@example.com");
  assert.equal(Date.parse(got!.sentAt!), Date.parse("2026-12-25T10:00:00Z"));
  // A sent-at with no address waiting (Supabase leaves it after a confirm) is not a waiting change.
  await db.query("update auth.users set email_change = '' where id = $1", [ANN]);
  assert.deepEqual(await get(db, ANN), { email: "ann@example.com", pending: null, sentAt: null });
  // It builds and reads on the bare test stand-in too (no email columns).
  const bare = await database(false);
  assert.deepEqual(await get(bare, ANN), { email: null, pending: null, sentAt: null });
  await db.close();
  await bare.close();
});

test("server_account_email_begin audits each request with ids only, spaces them per account, and needs an account", async () => {
  const db = await database();
  assert.deepEqual(await begin(db, GHOST), { status: "no-user" });
  assert.deepEqual(await begin(db, BOB), { status: "no-account" });
  assert.deepEqual(await audit(db), [], "a refused start writes nothing");

  assert.deepEqual(await begin(db, ANN), { status: "ok" });
  assert.deepEqual(await audit(db), [{ actor: ANN, subject: ANN, action: "account.email_change_requested", detail: {} }]);
  const soon = await begin(db, ANN, 120);
  assert.equal(soon.status, "too-soon");
  assert.ok(soon.retryAfter! > 100 && soon.retryAfter! <= 120, `retryAfter ${soon.retryAfter}`);
  assert.equal((await audit(db)).length, 1, "too-soon is not audited");

  // Past the spacing, the next request goes.
  await db.query("update public.audit_log set at = now() - interval '121 seconds'");
  assert.deepEqual(await begin(db, ANN, 120), { status: "ok" });

  // Supabase's own last send counts too (a change asked for some other way).
  await db.query("update public.audit_log set at = now() - interval '1 day'");
  await waiting(db, ANN, "ann.new@example.com", "now() - interval '30 seconds'");
  const sent = await begin(db, ANN, 120);
  assert.equal(sent.status, "too-soon");
  assert.ok(sent.retryAfter! > 80 && sent.retryAfter! <= 90, `retryAfter ${sent.retryAfter}`);

  // Nothing in the audit log holds an address.
  const { rows } = await db.query<{ t: string }>("select string_agg(detail::text || coalesce(actor::text, ''), ' ') as t from public.audit_log");
  assert.ok(!rows[0].t.includes("@"));
  await db.close();
});

test("server_account_email_begin replaces the waiting change: its address and email-change tokens go before the request, for the caller only", async () => {
  const db = await database();
  await db.query(`update auth.users set email = 'bob@example.com' where id = $1`, [BOB]);
  await waiting(db, ANN, "ann.b@example.com", "now() - interval '10 minutes'");
  await waiting(db, BOB, "bob.new@example.com", "now() - interval '10 minutes'");
  const bobBefore = await authState(db, BOB);

  assert.deepEqual(await begin(db, ANN, 120), { status: "ok" });
  // Ann's older change is gone, so its link stops working; a reset link in flight keeps working.
  assert.deepEqual(await authState(db, ANN), {
    user: { email: "ann@example.com", email_change: "", email_change_token_new: "", email_change_token_current: "", email_change_confirm_status: 0, email_change_sent_at: null },
    tokens: ["recovery_token"],
  });
  assert.deepEqual(await get(db, ANN), { email: "ann@example.com", pending: null, sentAt: null });
  // Bob's waiting change and tokens are untouched.
  assert.deepEqual(await authState(db, BOB), bobBefore);
  assert.equal(bobBefore.user.email_change, "bob.new@example.com");
  assert.deepEqual(bobBefore.tokens, ["email_change_token_current", "email_change_token_new", "recovery_token"]);

  // Too soon changes nothing at all: the change waiting stays.
  await waiting(db, ANN, "ann.c@example.com");
  assert.equal((await begin(db, ANN, 120)).status, "too-soon");
  assert.equal((await get(db, ANN))?.pending, "ann.c@example.com");

  // Where it may not touch auth.users, the request still goes (and is audited).
  const bare = await database(false);
  assert.deepEqual(await begin(bare, ANN, 120), { status: "ok" });
  assert.deepEqual((await audit(bare)).map((e) => e.action), ["account.email_change_requested"]);
  await db.close();
  await bare.close();
});

test("server_account_email_cancel clears Supabase Auth's waiting change and its email-change tokens only, and audits it", async () => {
  const db = await database();
  assert.equal(await cancel(db, GHOST), "no-user");
  assert.equal(await cancel(db, BOB), "no-account");
  // Bob has a change waiting too (and an account), to show Ann's cancel never reaches it.
  await db.query(`update auth.users set email = 'bob@example.com' where id = $1`, [BOB]);
  await db.query(`insert into public.accounts (user_id, display_name) values ($1, 'Bob')`, [BOB]);
  await waiting(db, BOB, "bob.new@example.com");
  const bobBefore = await authState(db, BOB);
  await waiting(db, ANN, "ann.new@example.com");
  assert.equal(await cancel(db, ANN), "cancelled");
  assert.deepEqual(await authState(db, BOB), bobBefore, "Bob's waiting change and tokens are untouched");
  assert.equal((await get(db, BOB))?.pending, "bob.new@example.com");
  assert.deepEqual(bobBefore.tokens, ["email_change_token_current", "email_change_token_new", "recovery_token"]);
  const { rows } = await db.query("select email, email_change, email_change_token_new, email_change_token_current, email_change_confirm_status, email_change_sent_at from auth.users where id = $1", [ANN]);
  assert.deepEqual(rows[0], { email: "ann@example.com", email_change: "", email_change_token_new: "", email_change_token_current: "", email_change_confirm_status: 0, email_change_sent_at: null });
  const tokens = await db.query<{ token_type: string }>("select token_type::text from auth.one_time_tokens where user_id = $1", [ANN]);
  assert.deepEqual(tokens.rows.map((t) => t.token_type), ["recovery_token"], "a reset link in flight keeps working");
  assert.deepEqual(await get(db, ANN), { email: "ann@example.com", pending: null, sentAt: null });
  // Cancel with nothing waiting answers the same and is audited the same.
  assert.equal(await cancel(db, ANN), "cancelled");
  assert.deepEqual((await audit(db)).map((e) => [e.action, e.actor, e.subject, e.detail]), [
    ["account.email_change_cancelled", ANN, ANN, {}],
    ["account.email_change_cancelled", ANN, ANN, {}],
  ]);
  await db.close();
});

test("server_account_email_cancel answers not-allowed and changes nothing where it can't update auth.users", async () => {
  const bare = await database(false);
  assert.equal(await cancel(bare, ANN), "not-allowed");
  assert.deepEqual(await audit(bare), []);
  await bare.close();

  // A function owner without update on auth.users (as a hosted database may be).
  const db = await database();
  await waiting(db, ANN, "ann.new@example.com");
  await db.exec(`
    create role email_owner nologin bypassrls;
    grant usage on schema auth to email_owner;
    grant select on auth.users to email_owner;
    grant select, insert on public.audit_log, public.accounts to email_owner;
    grant execute on function public.account_audit(uuid, uuid, text, jsonb) to email_owner;
    alter function public.server_account_email_cancel(uuid) owner to email_owner;
  `);
  assert.equal(await cancel(db, ANN), "not-allowed");
  assert.equal((await get(db, ANN))?.pending, "ann.new@example.com");
  assert.deepEqual(await audit(db), []);
  await db.close();
});

test("only runout_server may run 0233's functions", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    for (const call of [
      `select public.server_account_email_get('${ANN}')`,
      `select public.server_account_email_begin('${ANN}', 1)`,
      `select public.server_account_email_cancel('${ANN}')`,
    ]) {
      await assert.rejects(db.query(call), /permission denied/, `${role}: ${call}`);
    }
    await db.exec("reset role");
  }
  await db.close();
});
