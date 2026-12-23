// 0200_push_tokens.sql and @runout/db/push (PH8): a phone's push token is
// saved against a live sign-up only with that sign-up's private code, each
// notification is claimed once, and a token goes when the sign-up is
// withdrawn, the event ends or is deleted, Expo drops the phone, or 30 days
// pass (the daily purge, also run by every put and claim); no token is saved
// once the event is done or cancelled. Nobody but runout_server can reach any of it, and only through the
// functions.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase, pgliteConnection } from "../src/local.ts";
import { pushStoreOver, type PushStore } from "../src/push-store.ts";

const KEY = "k".repeat(24);
const TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";
const TOKEN_C = "ExpoPushToken[cccccccccccccccccccccc]";

type Reply = { status: "confirmed" | "waitlisted" | "listed"; code?: string };

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

async function asAnon<T>(db: PGlite, run: () => Promise<T>): Promise<T> {
  await db.exec("set role anon");
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}

/** An event with sign-ups open, made the old way as the public role. */
const event = (db: PGlite, id: string, cap: number | null = null, name = "Thursday 9-Ball") =>
  asAnon(db, async () => {
    await db.query("select public.save_tournament($1, $2, $3, $4, 0)", [
      id,
      KEY,
      JSON.stringify({ id, name, date: "2026-12-17", entryFee: 30, status: "setup" }),
      JSON.stringify({ id }),
    ]);
    await db.query("select public.set_signup($1, $2, true, $3)", [id, KEY, cap]);
  });

/** Signs up as the public role (0011's sign_up); answers the code and the sign-up's id. */
async function signUp(db: PGlite, id: string, name: string, phone: string) {
  const reply = await asAnon(db, async () => (await db.query<{ r: Reply }>("select public.sign_up($1, $2, $3) as r", [id, name, phone])).rows[0].r);
  assert.match(reply.code ?? "", /^[0-9a-f]{32}$/, `${name} gets a code`);
  const reg = await db.query<{ id: string }>("select id::text as id from public.registrations where event_id = $1 and name = $2", [id, name]);
  return { code: reply.code ?? "", registrationId: reg.rows[0].id, status: reply.status };
}

const tokensOf = async (db: PGlite, id: string) =>
  (await db.query<{ token: string }>("select token from public.push_tokens where event_id = $1 order by token", [id])).rows.map((r) => r.token);

async function setup() {
  const db = await freshDatabase();
  const push: PushStore = pushStoreOver(pgliteConnection(db));
  return { db, push };
}

test("a token is saved only with a live sign-up's own code, and a second put replaces the first", async () => {
  const { db, push } = await setup();
  await event(db, "push0001");
  await event(db, "push0002");
  const ann = await signUp(db, "push0001", "Ann", "416-555-0101");
  const other = await signUp(db, "push0002", "Ann", "416-555-0101");

  assert.equal(await push.putToken("push0001", ann.code, TOKEN_A), true);
  assert.deepEqual(await tokensOf(db, "push0001"), [TOKEN_A]);
  // A wrong code, another event's code, the code on the wrong event, a code that can't be one.
  assert.equal(await push.putToken("push0001", "0".repeat(32), TOKEN_B), false);
  assert.equal(await push.putToken("push0001", other.code, TOKEN_B), false);
  assert.equal(await push.putToken("push0002", ann.code, TOKEN_B), false);
  assert.equal(await push.putToken("push0001", "not a code", TOKEN_B), false);
  assert.equal(await push.putToken("nosuchev", ann.code, TOKEN_B), false);
  assert.deepEqual(await tokensOf(db, "push0001"), [TOKEN_A]);
  // The same sign-up again: the new token replaces the old one.
  assert.equal(await push.putToken("push0001", ann.code, TOKEN_B), true);
  assert.deepEqual(await tokensOf(db, "push0001"), [TOKEN_B]);
  // The code itself is stored nowhere in 0200's tables.
  const stored = await db.query<{ t: string }>("select (select json_agg(t) from public.push_tokens t)::text || (select coalesce(json_agg(s), '[]') from public.push_sent s)::text as t");
  assert.ok(!stored.rows[0].t.includes(ann.code));
  // Not an Expo token: refused by the function itself (the route checks first).
  await refuses(() => push.putToken("push0001", ann.code, "hello"), /not a push token/);
  await db.close();
});

test("a waitlisted sign-up may save a token; a withdrawn one may not", async () => {
  const { db, push } = await setup();
  await event(db, "push0003", 1);
  await signUp(db, "push0003", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0003", "Ben", "416-555-0102");
  assert.equal(ben.status, "waitlisted");
  assert.equal(await push.putToken("push0003", ben.code, TOKEN_B), true);
  await asAnon(db, () => db.query("select public.cancel_signup($1, $2)", ["push0003", ben.code]));
  assert.deepEqual(await tokensOf(db, "push0003"), [], "the cancel took the token");
  assert.equal(await push.putToken("push0003", ben.code, TOKEN_B), false, "a withdrawn sign-up gets no token");
  assert.deepEqual(await tokensOf(db, "push0003"), []);
  await db.close();
});

test("a claim answers the phones once per key; a sign-up with no token is recorded and answers nothing", async () => {
  const { db, push } = await setup();
  await event(db, "push0004", null, "Friday Night 8-Ball");
  const ann = await signUp(db, "push0004", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0004", "Ben", "416-555-0102");
  const cal = await signUp(db, "push0004", "Cal", "416-555-0103");
  await push.putToken("push0004", ann.code, TOKEN_A);
  await push.putToken("push0004", ben.code, TOKEN_B);

  const claim = { key: "table:m1:3", registrationIds: [ann.registrationId, ben.registrationId] };
  const first = await push.claim("push0004", [claim, { key: `promoted:${cal.registrationId}`, registrationIds: [cal.registrationId] }]);
  assert.deepEqual(
    [...first].sort((a, b) => a.token.localeCompare(b.token)),
    [
      { key: "table:m1:3", registrationId: ann.registrationId, token: TOKEN_A, eventName: "Friday Night 8-Ball" },
      { key: "table:m1:3", registrationId: ben.registrationId, token: TOKEN_B, eventName: "Friday Night 8-Ball" },
    ],
  );
  // The same claims again (the same copy saved again): nothing new to send, even after Cal adds a phone.
  await push.putToken("push0004", cal.code, TOKEN_C);
  assert.deepEqual(await push.claim("push0004", [claim, { key: `promoted:${cal.registrationId}`, registrationIds: [cal.registrationId] }]), []);
  const sent = await db.query<{ k: string }>("select dedupe_key as k from public.push_sent where event_id = 'push0004' order by 1");
  assert.deepEqual(sent.rows.map((r) => r.k), [`promoted:${cal.registrationId}`, "table:m1:3"]);
  // A new key is new: the same match on another table.
  const moved = await push.claim("push0004", [{ key: "table:m1:5", registrationIds: [ann.registrationId] }]);
  assert.deepEqual(moved.map((t) => t.token), [TOKEN_A]);
  assert.ok((await db.query("select 1 from public.push_tokens where token = $1 and last_used_at is not null", [TOKEN_A])).rows.length === 1, "a used token is stamped");
  // A sign-up of another event, or a junk id, is never answered for this event.
  await event(db, "push0005");
  const dan = await signUp(db, "push0005", "Dan", "416-555-0104");
  await push.putToken("push0005", dan.code, "ExponentPushToken[dddddddddddddddddddddd]");
  assert.deepEqual(await push.claim("push0004", [{ key: "table:m2:1", registrationIds: [dan.registrationId, "not-a-uuid"] }]), []);
  // No claims at all, and an empty list of sign-ups.
  assert.deepEqual(await push.claim("push0004", []), []);
  assert.deepEqual(await push.claim("push0004", [{ key: "table:m3:2", registrationIds: [] }]), []);
  await db.close();
});

test("withdrawing a sign-up deletes its token: a cancel by code, the director's old Remove, and the server's status change", async () => {
  const { db, push } = await setup();
  await event(db, "push0006");
  const ann = await signUp(db, "push0006", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0006", "Ben", "416-555-0102");
  const cal = await signUp(db, "push0006", "Cal", "416-555-0103");
  for (const [p, t] of [[ann, TOKEN_A], [ben, TOKEN_B], [cal, TOKEN_C]] as const) assert.equal(await push.putToken("push0006", p.code, t), true);

  await asAnon(db, () => db.query("select public.cancel_signup($1, $2)", ["push0006", ann.code]));
  assert.deepEqual(await tokensOf(db, "push0006"), [TOKEN_C, TOKEN_B].sort());
  await asAnon(db, () => db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", ["push0006", KEY, ben.registrationId]));
  assert.deepEqual(await tokensOf(db, "push0006"), [TOKEN_C]);
  // The server's signup-admin route writes the status as runout_server.
  await db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query("update public.registrations set status = 'withdrawn' where id = $1", [cal.registrationId]);
  });
  assert.deepEqual(await tokensOf(db, "push0006"), []);
  // Restored by the director: still no token until the phone sends one again.
  await asAnon(db, () => db.query("select public.set_registration_status($1, $2, $3, 'confirmed')", ["push0006", KEY, cal.registrationId]));
  assert.deepEqual(await tokensOf(db, "push0006"), []);
  await db.close();
});

test("forgetEvent and forgetTokens delete; deleting the event deletes both tables' rows", async () => {
  const { db, push } = await setup();
  await event(db, "push0007");
  await event(db, "push0008");
  const ann = await signUp(db, "push0007", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0007", "Ben", "416-555-0102");
  const cal = await signUp(db, "push0008", "Cal", "416-555-0103");
  await push.putToken("push0007", ann.code, TOKEN_A);
  await push.putToken("push0007", ben.code, TOKEN_B);
  await push.putToken("push0008", cal.code, TOKEN_C);
  await push.claim("push0007", [{ key: "table:m1:1", registrationIds: [ann.registrationId] }]);

  assert.equal(await push.forgetTokens([TOKEN_B, TOKEN_B, "ExponentPushToken[zzzzzzzzzzzzzzzzzzzzzz]"]), 1);
  assert.deepEqual(await tokensOf(db, "push0007"), [TOKEN_A]);
  assert.equal(await push.forgetTokens([]), 0);
  assert.equal(await push.forgetEvent("push0007"), 1);
  assert.equal(await push.forgetEvent("push0007"), 0, "again: nothing left");
  assert.deepEqual(await tokensOf(db, "push0008"), [TOKEN_C], "another event's tokens stay");

  // Deleting an event (as delete_event or a cascade does) takes its tokens and its sent keys.
  await push.claim("push0008", [{ key: "table:m9:2", registrationIds: [cal.registrationId] }]);
  await db.query("delete from public.tournaments where id = 'push0008'");
  assert.equal((await db.query("select 1 from public.push_tokens where event_id = 'push0008'")).rows.length, 0);
  assert.equal((await db.query("select 1 from public.push_sent where event_id = 'push0008'")).rows.length, 0);
  // More than the function's 100 at once is split, not refused.
  const many = Array.from({ length: 250 }, (_, i) => `ExponentPushToken[${String(i).padStart(12, "x")}]`);
  assert.equal(await push.forgetTokens(many), 0);
  await db.close();
});

test("deleteToken: true once, then false, so a retry is safe", async () => {
  const { db, push } = await setup();
  await event(db, "push0009");
  const ann = await signUp(db, "push0009", "Ann", "416-555-0101");
  await push.putToken("push0009", ann.code, TOKEN_A);
  assert.equal(await push.deleteToken("push0009", "f".repeat(32)), false);
  assert.equal(await push.deleteToken("push0009", ann.code), true);
  assert.equal(await push.deleteToken("push0009", ann.code), false);
  assert.deepEqual(await tokensOf(db, "push0009"), []);
  await db.close();
});

test("a claim also runs the purge: it deletes tokens and sent keys older than 30 days", async () => {
  const { db, push } = await setup();
  await event(db, "push0010");
  const ann = await signUp(db, "push0010", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0010", "Ben", "416-555-0102");
  await push.putToken("push0010", ann.code, TOKEN_A);
  await push.putToken("push0010", ben.code, TOKEN_B);
  await push.claim("push0010", [{ key: "table:old:1", registrationIds: [] }]);
  await db.query("update public.push_tokens set created_at = now() - interval '31 days' where token = $1", [TOKEN_A]);
  await db.query("update public.push_sent set created_at = now() - interval '31 days'");
  await push.claim("push0010", [{ key: "table:new:2", registrationIds: [] }]);
  assert.deepEqual(await tokensOf(db, "push0010"), [TOKEN_B]);
  const sent = await db.query<{ k: string }>("select dedupe_key as k from public.push_sent order by 1");
  assert.deepEqual(sent.rows.map((r) => r.k), ["table:new:2"]);
  // The old key is gone, so it could be claimed again: a 30 day old match is long over by then.
  await db.close();
});

test("nobody reaches 0200's tables directly, and only runout_server runs its functions; also after a re-run", async () => {
  const db = await freshDatabase();
  await db.exec(MIGRATION);
  for (const role of ["anon", "authenticated", "runout_server"]) {
    for (const table of ["push_tokens", "push_sent"]) {
      const { rows } = await db.query<{ ok: boolean }>(
        "select has_table_privilege($1, $2, 'select') or has_table_privilege($1, $2, 'insert') or has_table_privilege($1, $2, 'update') or has_table_privilege($1, $2, 'delete') as ok",
        [role, `public.${table}`],
      );
      assert.equal(rows[0].ok, false, `${role} has nothing on ${table}`);
    }
  }
  const fns = [
    "public.server_push_token_put(text, text, text)",
    "public.server_push_token_delete(text, text)",
    "public.server_push_claim(text, jsonb)",
    "public.server_push_forget_event(text)",
    "public.server_push_forget_tokens(text[])",
  ];
  for (const fn of [...fns, "public.push_token_drop()"]) {
    for (const role of ["anon", "authenticated"]) {
      const { rows } = await db.query<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [role, fn]);
      assert.equal(rows[0].ok, false, `${role} can't run ${fn}`);
    }
    const { rows } = await db.query<{ ok: boolean }>("select has_function_privilege('runout_server', $1, 'execute') as ok", [fn]);
    assert.equal(rows[0].ok, fn !== "public.push_token_drop()", `runout_server and ${fn}`);
  }
  const rls = await db.query<{ r: boolean }>("select bool_and(relrowsecurity) as r from pg_class where oid in ('public.push_tokens'::regclass, 'public.push_sent'::regclass)");
  assert.equal(rls.rows[0].r, true);
  assert.equal((await db.query("select 1 from pg_policies where tablename in ('push_tokens', 'push_sent')")).rows.length, 0);
  await event(db, "push0011");
  await db.exec("set role anon");
  await refuses(() => db.query("select * from public.push_tokens"), /permission denied/);
  await refuses(() => db.query("select public.server_push_forget_event('push0011')"), /permission denied/);
  await db.exec("reset role");
  await db.exec("set role runout_server");
  await refuses(() => db.query("select * from public.push_sent"), /permission denied/);
  await refuses(() => db.query("insert into public.push_tokens (registration_id, event_id, token) values (gen_random_uuid(), 'push0011', 'x')"), /permission denied/);
  await db.exec("reset role");
  await db.close();
});

/** The event's copy as a save leaves it: status done, or a cancel noted. */
const over = (db: PGlite, id: string, change: "done" | "cancelled") =>
  db.query("update public.tournaments set state = state || $2::jsonb where id = $1", [
    id,
    JSON.stringify(change === "done" ? { status: "done" } : { cancelled: { at: "2026-12-17T22:00:00.000Z", reason: "" } }),
  ]);

test("a put refuses once the event is done or cancelled, so no token lands after the event's forget", async () => {
  const { db, push } = await setup();
  await event(db, "push0020");
  await event(db, "push0021");
  const ann = await signUp(db, "push0020", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0021", "Ben", "416-555-0102");
  assert.equal(await push.putToken("push0020", ann.code, TOKEN_A), true, "a running event takes the token");
  await over(db, "push0020", "done");
  await push.forgetEvent("push0020");
  assert.equal(await push.putToken("push0020", ann.code, TOKEN_B), false, "done: refused");
  assert.deepEqual(await tokensOf(db, "push0020"), []);
  await over(db, "push0021", "cancelled");
  assert.equal(await push.putToken("push0021", ben.code, TOKEN_B), false, "cancelled: refused");
  assert.deepEqual(await tokensOf(db, "push0021"), []);
  // A cancel taken back (the copy says cancelled: null) takes tokens again.
  await db.query("update public.tournaments set state = state || '{\"cancelled\": null}'::jsonb where id = 'push0021'");
  assert.equal(await push.putToken("push0021", ben.code, TOKEN_B), true);
  await db.close();
});

test("the daily purge deletes a 31 day old token with no claim, an over event's tokens, and old sent keys; puts run it too", async () => {
  const { db, push } = await setup();
  for (const id of ["push0022", "push0023", "push0024"]) await event(db, id);
  const ann = await signUp(db, "push0022", "Ann", "416-555-0101");
  const ben = await signUp(db, "push0022", "Ben", "416-555-0102");
  const cal = await signUp(db, "push0023", "Cal", "416-555-0103");
  const dan = await signUp(db, "push0024", "Dan", "416-555-0104");
  await push.putToken("push0022", ann.code, TOKEN_A);
  await push.putToken("push0022", ben.code, TOKEN_B);
  await push.putToken("push0023", cal.code, TOKEN_C);
  await push.claim("push0022", [{ key: "table:old:1", registrationIds: [] }, { key: "table:new:2", registrationIds: [] }]);
  await db.query("update public.push_tokens set created_at = now() - interval '31 days' where token = $1", [TOKEN_A]);
  await db.query("update public.push_tokens set created_at = now() - interval '29 days' where token = $1", [TOKEN_B]);
  await db.query("update public.push_sent set created_at = now() - interval '31 days' where dedupe_key = 'table:old:1'");
  // push0023 ended through a save that never reached the server's forget (the old path, or push off then).
  await over(db, "push0023", "done");

  // What the cron job runs, with no claim and no put in between.
  const purged = await db.query<{ n: number }>("select public.push_purge() as n");
  assert.equal(purged.rows[0].n, 3, "Ann's old token, push0023's token and the old sent key");
  assert.deepEqual(await tokensOf(db, "push0022"), [TOKEN_B], "29 days stays");
  assert.deepEqual(await tokensOf(db, "push0023"), []);
  const sent = await db.query<{ k: string }>("select dedupe_key as k from public.push_sent order by 1");
  assert.deepEqual(sent.rows.map((r) => r.k), ["table:new:2"]);
  assert.equal((await db.query<{ n: number }>("select public.push_purge() as n")).rows[0].n, 0, "nothing left to purge");

  // A put on any event runs the purge too (up to 100 rows).
  await db.query("update public.push_tokens set created_at = now() - interval '31 days' where token = $1", [TOKEN_B]);
  assert.equal(await push.putToken("push0024", dan.code, "ExponentPushToken[dddddddddddddddddddddd]"), true);
  assert.deepEqual(await tokensOf(db, "push0022"), [], "Ben's token went with Dan's put");
  await db.close();
});

test("0200 schedules the daily purge with pg_cron where it exists, and runs without it", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../supabase/migrations/0200_push_tokens.sql", import.meta.url), "utf8");
  // Without pg_cron (PGlite): the migrations ran, nothing was scheduled.
  const { db } = await setup();
  assert.equal((await db.query("select 1 from pg_extension where extname = 'pg_cron'")).rows.length, 0);
  // A stand-in for pg_cron's cron.schedule(name, schedule, command), which replaces a job by name.
  await db.exec(`
    create schema cron;
    create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as $$
      insert into cron.job values (p_name, p_schedule, p_command)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
      select 1::bigint;
    $$;`);
  await db.exec(sql);
  await db.exec(sql);
  const jobs = await db.query<{ jobname: string; schedule: string; command: string }>("select * from cron.job");
  assert.deepEqual(jobs.rows, [{ jobname: "runout-push-purge", schedule: "23 4 * * *", command: "select public.push_purge()" }], "one daily job, replaced on a re-run");
  // The job's command runs as written (pg_cron runs it as the owner).
  await db.exec(jobs.rows[0].command);
  await db.close();
});
