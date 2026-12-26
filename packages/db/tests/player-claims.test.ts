// Migration 0239 on PGlite (decision 0046): a director's one-time claim code for
// a typed-in walk-in, the player's claim with it, the director's and an admin's
// removal of a link, and who may run or read any of it. The routes over these
// functions are in packages/api/tests/claims-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const WALKIN = "33333333-3333-4333-8333-333333333333";
const WALKIN2 = "44444444-4444-4444-8444-444444444444";
const OTHER_EVENT_WALKIN = "55555555-5555-4555-8555-555555555555";
const SIGNED_UP = "11111111-1111-4111-8111-111111111111";
const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
  { kind: "marketing", version: "v1", granted: false },
]);
const hash = (code: string) => createHash("sha256").update(`runout-claim-v1:${code}`).digest("hex");

async function database() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  // ev1: a sign-up on the list (entry p_ann) and two typed-in walk-ins (p_walk, p_walk2). ev2: one walk-in.
  await db.exec(`
    insert into public.tournaments (id, state) values ('ev1', '{"name":"Friday 9-ball"}'), ('ev2', '{"name":"Sunday 8-ball"}');
    insert into public.players (id, name, phone, phone_key, email) values
      ('${SIGNED_UP}', 'Ann Lee', '416 555 0101', '4165550101', 'ann@example.com');
    insert into public.players (id, name, only_in_event) values
      ('${WALKIN}', 'Walk In Will', 'ev1'), ('${WALKIN2}', 'Second Sam', 'ev1'), ('${OTHER_EVENT_WALKIN}', 'Other Olu', 'ev2');
    insert into public.registrations (event_id, player_id, name, phone, status, source, entry_id) values
      ('ev1', '${SIGNED_UP}', 'Ann Lee', '416 555 0101', 'confirmed', 'signup', 'p_ann'),
      ('ev1', '${WALKIN}', 'Walk In Will', null, 'confirmed', 'director', 'p_walk'),
      ('ev1', '${WALKIN2}', 'Second Sam', null, 'withdrawn', 'director', 'p_walk2'),
      ('ev2', '${OTHER_EVENT_WALKIN}', 'Other Olu', null, 'confirmed', 'director', 'p_olu');
  `);
  for (const [user, name] of [
    [ANN, "Ann"],
    [BOB, "Bob"],
  ]) {
    await server(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [user, name, CONSENTS]);
  }
  return db;
}

async function asServer<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r;
const server = <T>(db: PGlite, sql: string, params: unknown[] = []) => asServer(db, () => one<T>(db, sql, params));
const issue = (db: PGlite, event: string, entry: string, code: string, seconds = 900) =>
  server<Record<string, unknown>>(db, "select public.server_claim_code_issue($1, $2, $3, $4) as r", [event, entry, hash(code), seconds]);
const claim = (db: PGlite, user: string, code: string) => server<Record<string, unknown>>(db, "select public.server_account_claim($1, $2) as r", [user, hash(code)]);
const undo = (db: PGlite, event: string, entry: string) => server<Record<string, unknown>>(db, "select public.server_claim_undo($1, $2) as r", [event, entry]);
const adminUnlink = (db: PGlite, actor: string, user: string, player: string) =>
  server<string>(db, "select public.server_admin_unlink_player($1, $2, $3) as r", [actor, user, player]);
const linksOf = async (db: PGlite, user: string) =>
  (await db.query<{ player_id: string }>("select player_id from public.account_players where user_id = $1 order by player_id", [user])).rows.map((r) => r.player_id);
const audit = async (db: PGlite) =>
  (await db.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>(
    "select action, actor, subject, detail from public.audit_log where action like 'player.%' order by id",
  )).rows;
const codes = async (db: PGlite) => (await db.query<Record<string, unknown>>("select * from public.player_claim_codes order by created_at")).rows;

test("a director's code for a typed-in walk-in: issued with the name and when it stops, stored as its hash only, audited with ids", async () => {
  const db = await database();
  const before = Date.now();
  const r = await issue(db, "ev1", "p_walk", "ABCDEFGH");
  assert.equal(r.status, "issued");
  assert.equal(r.name, "Walk In Will");
  const expires = Date.parse(String(r.expiresAt));
  assert.ok(expires >= before + 899_000 && expires <= Date.now() + 901_000, "15 minutes from now");
  const stored = await codes(db);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].code_hash, hash("ABCDEFGH"));
  assert.ok(!JSON.stringify(stored).includes("ABCDEFGH"), "never the code itself");
  assert.deepEqual(await audit(db), [{ action: "player.claim_code_issued", actor: null, subject: null, detail: { eventId: "ev1", playerId: WALKIN } }]);
});

test("no code for a sign-up's record (it may span events), for an entry not saved yet, or for another event's walk-in", async () => {
  const db = await database();
  assert.deepEqual(await issue(db, "ev1", "p_ann", "ABCDEFGH"), { status: "signed-up" });
  assert.deepEqual(await issue(db, "ev1", "p_nobody", "ABCDEFGH"), { status: "not-found" });
  assert.deepEqual(await issue(db, "ev1", "p_olu", "ABCDEFGH"), { status: "not-found" }, "ev2's walk-in through ev1's key");
  assert.deepEqual(await issue(db, "ev9", "p_walk", "ABCDEFGH"), { status: "not-found" });
  assert.equal((await codes(db)).length, 0);
  assert.equal((await audit(db)).length, 0);
});

test("a typed-in row that is not the event's own record (a players row with a phone) is refused as a sign-up", async () => {
  const db = await database();
  // A director row pointing at a phone record can't come from 0003, but the function must still refuse it.
  await db.exec(`insert into public.registrations (event_id, player_id, name, status, source, entry_id) values ('ev2', '${SIGNED_UP}', 'Ann Lee', 'confirmed', 'director', 'p_odd')`);
  assert.deepEqual(await issue(db, "ev2", "p_odd", "ABCDEFGH"), { status: "signed-up" });
  assert.deepEqual(await undo(db, "ev2", "p_odd"), { status: "signed-up" });
});

test("the player's claim links the record once; the code goes; a second use or a wrong code finds nothing", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "ABCDEFGH");
  assert.deepEqual(await claim(db, ANN, "ABCDEFGJ"), { status: "not-found" }, "one symbol off");
  assert.deepEqual(await claim(db, ANN, "ABCDEFGH"), { status: "linked", playerId: WALKIN, name: "Walk In Will" });
  assert.deepEqual(await linksOf(db, ANN), [WALKIN]);
  assert.equal((await codes(db)).length, 0, "used: deleted at once");
  assert.deepEqual(await claim(db, ANN, "ABCDEFGH"), { status: "not-found" });
  assert.deepEqual(await claim(db, BOB, "ABCDEFGH"), { status: "not-found" });
  const entries = await audit(db);
  assert.deepEqual(entries.at(-1), { action: "player.claimed", actor: ANN, subject: ANN, detail: { eventId: "ev1", playerId: WALKIN } });
  assert.equal(entries.length, 2, "a wrong code and a used one write nothing");
});

test("a new code for the same player stops the old one; a code that ran out stops too", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  await issue(db, "ev1", "p_walk", "BBBBBBBB");
  assert.deepEqual(await claim(db, ANN, "AAAAAAAA"), { status: "not-found" });
  await issue(db, "ev1", "p_walk2", "CCCCCCCC");
  await db.query("update public.player_claim_codes set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where code_hash = $1", [hash("CCCCCCCC")]);
  assert.deepEqual(await claim(db, ANN, "CCCCCCCC"), { status: "not-found" }, "ran out");
  assert.deepEqual(await claim(db, ANN, "BBBBBBBB"), { status: "linked", playerId: WALKIN, name: "Walk In Will" });
});

test("one account per record: another account's claim is refused as taken; the director's removal of the wrong link also deletes the codes, so the right person claims with a fresh one", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  assert.equal((await claim(db, BOB, "AAAAAAAA")).status, "linked", "Bob got there first (a wrong claim)");
  await issue(db, "ev1", "p_walk", "BBBBBBBB");
  assert.deepEqual(await claim(db, ANN, "BBBBBBBB"), { status: "taken" });
  assert.deepEqual(await linksOf(db, ANN), []);
  assert.deepEqual(await undo(db, "ev1", "p_walk"), { status: "done" });
  assert.deepEqual(await linksOf(db, BOB), []);
  // Undo also clears the record's live codes, so Ann needs a fresh one.
  assert.deepEqual(await claim(db, ANN, "BBBBBBBB"), { status: "not-found" });
  await issue(db, "ev1", "p_walk", "CCCCCCCC");
  assert.equal((await claim(db, ANN, "CCCCCCCC")).status, "linked");
  const removed = (await audit(db)).find((e) => e.action === "player.link_removed");
  assert.deepEqual(removed, { action: "player.link_removed", actor: null, subject: BOB, detail: { eventId: "ev1", playerId: WALKIN, by: "director" } });
});

test("claiming a record already on your own account answers already and uses up the code", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  await claim(db, ANN, "AAAAAAAA");
  await issue(db, "ev1", "p_walk", "BBBBBBBB");
  assert.deepEqual(await claim(db, ANN, "BBBBBBBB"), { status: "already", playerId: WALKIN, name: "Walk In Will" });
  assert.equal((await codes(db)).length, 0);
});

test("undo answers done whether or not an account was linked, and audits only a real removal", async () => {
  const db = await database();
  assert.deepEqual(await undo(db, "ev1", "p_walk"), { status: "done" });
  assert.deepEqual(await undo(db, "ev1", "p_ann"), { status: "signed-up" });
  assert.deepEqual(await undo(db, "ev1", "p_nobody"), { status: "not-found" });
  assert.equal((await audit(db)).length, 0);
});

test("without an account there is nothing to claim to; a malformed hash finds nothing", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  assert.deepEqual(await claim(db, CAL, "AAAAAAAA"), { status: "no-account" });
  assert.deepEqual(await server(db, "select public.server_account_claim($1, 'not a hash') as r", [ANN]), { status: "not-found" });
  assert.equal((await codes(db)).length, 1, "the code still works for the right person");
});

test("a code row pointing at a phone record (never made by issue) can't link it", async () => {
  const db = await database();
  await db.query("insert into public.player_claim_codes (code_hash, event_id, player_id, expires_at) values ($1, 'ev1', $2, now() + interval '10 minutes')", [
    hash("PHONEREC"),
    SIGNED_UP,
  ]);
  assert.deepEqual(await claim(db, ANN, "PHONEREC"), { status: "not-found" });
  assert.deepEqual(await linksOf(db, ANN), []);
});

test("issue refuses a malformed hash or a code that works too long or too briefly", async () => {
  const db = await database();
  await assert.rejects(server(db, "select public.server_claim_code_issue('ev1', 'p_walk', 'abc', 900) as r"), /64 hex/);
  await assert.rejects(issue(db, "ev1", "p_walk", "AAAAAAAA", 30), /1 to 60 minutes/);
  await assert.rejects(issue(db, "ev1", "p_walk", "AAAAAAAA", 3601), /1 to 60 minutes/);
});

test("an admin removes any link (a sign-up code's too); anyone else can't; a link that isn't there says so", async () => {
  const db = await database();
  await server(db, "select public.server_account_create($1, 'Cal', $2::jsonb) as r", [CAL, CONSENTS]);
  await db.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [CAL]);
  await db.query("insert into public.account_players (user_id, player_id) values ($1, $2)", [ANN, SIGNED_UP]);
  assert.equal(await adminUnlink(db, BOB, ANN, SIGNED_UP), "not-admin");
  assert.deepEqual(await linksOf(db, ANN), [SIGNED_UP]);
  assert.equal(await adminUnlink(db, CAL, ANN, SIGNED_UP), "removed");
  assert.equal(await adminUnlink(db, CAL, ANN, SIGNED_UP), "not-linked");
  assert.deepEqual(await linksOf(db, ANN), []);
  assert.deepEqual((await audit(db)).at(-1), { action: "player.link_removed", actor: CAL, subject: ANN, detail: { playerId: SIGNED_UP, by: "admin" } });
});

test("an admin's removal names one account: on an old claim entry, after the record moved to another account, it is not-linked and the new owner keeps the link", async () => {
  const db = await database();
  await server(db, "select public.server_account_create($1, 'Cal', $2::jsonb) as r", [CAL, CONSENTS]);
  await db.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [CAL]);
  // Ann claims (the player.claimed entry an admin would later open), the director undoes it, Bob claims.
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  assert.equal((await claim(db, ANN, "AAAAAAAA")).status, "linked");
  await undo(db, "ev1", "p_walk");
  await issue(db, "ev1", "p_walk", "BBBBBBBB");
  assert.equal((await claim(db, BOB, "BBBBBBBB")).status, "linked");
  // A live code for the record too, so a wrong removal would show by deleting it.
  await issue(db, "ev1", "p_walk", "CCCCCCCC");
  const before = await audit(db);
  // Remove link on Ann's old entry names Ann and the record.
  assert.equal(await adminUnlink(db, CAL, ANN, WALKIN), "not-linked");
  assert.deepEqual(await linksOf(db, BOB), [WALKIN], "Bob, the new owner, keeps the link");
  assert.deepEqual(await linksOf(db, ANN), []);
  assert.equal((await codes(db)).length, 1, "the record's live code is untouched");
  assert.deepEqual(await audit(db), before, "nothing is audited, under either account");
  // Naming the right account removes it.
  assert.equal(await adminUnlink(db, CAL, BOB, WALKIN), "removed");
  assert.deepEqual(await linksOf(db, BOB), []);
  assert.deepEqual((await audit(db)).at(-1), { action: "player.link_removed", actor: CAL, subject: BOB, detail: { playerId: WALKIN, by: "admin" } });
});

test("deleting the event deletes its walk-ins, their links and codes", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk2", "AAAAAAAA");
  await issue(db, "ev1", "p_walk", "BBBBBBBB");
  await claim(db, ANN, "BBBBBBBB");
  await db.exec("delete from public.registrations where event_id = 'ev1'; delete from public.tournaments where id = 'ev1'");
  assert.deepEqual(await linksOf(db, ANN), []);
  assert.equal((await codes(db)).length, 0);
});

test("only the server may run the four functions; nobody reads the codes table through the app's keys", async () => {
  const db = await database();
  const fns = [
    "public.server_claim_code_issue(text, text, text, integer)",
    "public.server_account_claim(uuid, text)",
    "public.server_claim_undo(text, text)",
    "public.server_admin_unlink_player(uuid, uuid, uuid)",
  ];
  for (const fn of fns) {
    for (const role of ["anon", "authenticated"]) {
      const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege('${role}', '${fn}', 'execute') as ok`);
      assert.equal(rows[0].ok, false, `${role} on ${fn}`);
    }
    const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege('runout_server', '${fn}', 'execute') as ok`);
    assert.equal(rows[0].ok, true, `runout_server on ${fn}`);
  }
  for (const role of ["anon", "authenticated", "runout_server"]) {
    const { rows } = await db.query<{ ok: boolean }>(`select has_table_privilege('${role}', 'public.player_claim_codes', 'select') as ok`);
    assert.equal(rows[0].ok, false, `${role} can't read the codes`);
  }
});

/** A cron schema with pg_cron's cron.schedule(text, text, text): insert, or replace the job of the same name (as in retention-jobs.test.ts). */
async function fakeCron(db: PGlite) {
  await db.exec(`
    create schema cron;
    create table cron.job (jobid bigserial primary key, jobname text unique, schedule text not null, command text not null);
    create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $f$
      insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
      returning jobid
    $f$;
  `);
}
const M0239 = readFileSync(new URL("../supabase/migrations/0239_player_claims.sql", import.meta.url), "utf8");

test("codes that ran out are deleted by a pg_cron job every 5 minutes, where pg_cron is on; a re-run keeps one job; live codes stay", async () => {
  const db = await database(); // every migration ran before cron existed: nothing scheduled, the file still succeeded
  assert.equal((await db.query("select 1 from pg_namespace where nspname = 'cron'")).rows.length, 0);
  await fakeCron(db);
  await db.exec(M0239);
  await db.exec(M0239);
  const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>("select jobname, schedule, command from cron.job order by jobname")).rows;
  assert.deepEqual(jobs, [{ jobname: "runout-claim-code-purge", schedule: "*/5 * * * *", command: "select public.claim_code_purge()" }]);
  // With no other code made or used, a code that ran out stays until the job runs; then it goes and the live one stays.
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  await issue(db, "ev1", "p_walk2", "BBBBBBBB");
  await db.query("update public.player_claim_codes set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where code_hash = $1", [hash("AAAAAAAA")]);
  assert.equal((await codes(db)).length, 2);
  await db.exec(jobs[0].command); // as pg_cron runs it, as the owner
  assert.deepEqual((await codes(db)).map((c) => c.code_hash), [hash("BBBBBBBB")]);
  assert.equal((await claim(db, ANN, "BBBBBBBB")).status, "linked");
});

test("only pg_cron (as the owner) runs the purge: no app role, the server included", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated", "runout_server"]) {
    const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege('${role}', 'public.claim_code_purge()', 'execute') as ok`);
    assert.equal(rows[0].ok, false, role);
  }
  const { rows } = await db.query<{ definer: boolean; config: string[] | null }>(
    "select prosecdef as definer, proconfig as config from pg_proc where oid = 'public.claim_code_purge()'::regprocedure",
  );
  assert.deepEqual(rows[0], { definer: true, config: ['search_path=""'] });
});

test("0239 runs again safely and keeps the other blocks' audit actions", async () => {
  const db = await database();
  await issue(db, "ev1", "p_walk", "AAAAAAAA");
  await db.exec(M0239);
  assert.equal((await codes(db)).length, 1, "the live code survives a re-run");
  const { rows } = await db.query<{ def: string }>(
    "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_action_check'",
  );
  for (const action of ["player.claim_code_issued", "player.claimed", "player.link_removed", "player.linked", "signup.updated", "account.email_change_requested"]) {
    assert.ok(rows[0].def.includes(`'${action}'`), action);
  }
  assert.equal((await claim(db, ANN, "AAAAAAAA")).status, "linked");
});
