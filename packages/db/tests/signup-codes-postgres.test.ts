// Races around a player cancelling their own sign-up (0011_signup_codes.sql),
// on a real Postgres server. PGlite has one connection, so it runs every call
// one after another and cannot show a call waiting on another's lock.
//
// Runs on a throwaway cluster when RUNOUT_PG_BIN names a Postgres 16 bin
// folder (src/cluster.ts, as the other race files; CI's races job sets it), or
// on a server you name with RUNOUT_TEST_PG, as a libpq connection string for a
// superuser, for example
//   RUNOUT_TEST_PG="host=/tmp/pg/sock user=postgres" node --test tests/signup-codes-postgres.test.ts
// with `psql` on the PATH (or RUNOUT_TEST_PSQL). Skipped with neither. It
// refuses any server not on this machine, makes its own database there and
// drops it at the end. The harness is the one in postgres.test.ts (#131).

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { MIGRATION, SUPABASE_SETUP } from "../src/local.ts";
import { startCluster, type Cluster } from "../src/cluster.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const NAMED = process.env.RUNOUT_TEST_PG;
let cluster: Cluster | null = null;
let SERVER = NAMED ?? "";
let PSQL = process.env.RUNOUT_TEST_PSQL ?? "psql";
const DB = `runout_codes_${process.pid}`;
const KEY = "k".repeat(24);
const BAD_LINK = /this sign-up link does not work/;

type Run = { out: string; err: string };

/** Runs `sql` in one psql session, in `dbname`. Never throws: errors come back in `err`. */
function psql(sql: string, dbname = DB): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(PSQL, ["-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", `${SERVER} dbname=${dbname}`], {
      // Only errors on stderr: the scripts' "already exists, skipping" notices are expected.
      env: { ...process.env, PGOPTIONS: "-c client_min_messages=error" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", () => resolve({ out: out.trim(), err: err.trim() }));
    child.stdin.end(sql);
  });
}

/** `sql` run in its own session, as the app's public role, started `ms` from now. */
const anonAfter = (ms: number, sql: string) =>
  new Promise<Run>((resolve) => setTimeout(() => resolve(psql(`set role anon;\n${sql}`)), ms));

/** The value of a one-row query, failing the test on any error. */
async function value(sql: string): Promise<string> {
  const r = await psql(sql);
  assert.equal(r.err, "", r.err);
  return r.out;
}

let events = 0;
/** A published event in setup with sign-ups open, as its director makes it. */
async function event(cap: number | null): Promise<string> {
  const id = `race${String(++events).padStart(4, "0")}`;
  const state = JSON.stringify({ id, name: "Race night", date: "2026-12-17", entryFee: 30, status: "setup" });
  await value(`set role anon;
    select public.save_tournament('${id}', '${KEY}', $j$${state}$j$::jsonb, '{}'::jsonb, 0);
    select public.set_signup('${id}', '${KEY}', true, ${cap ?? "null"});`);
  return id;
}

const signUp = (id: string, name: string, phone: string) => `select public.sign_up('${id}', '${name}', '${phone}') ->> 'code';`;
const cancel = (id: string, code: string) => `select coalesce(public.cancel_signup('${id}', '${code}') ->> 'status', 'null');`;
const mine = (id: string, code: string) => `select coalesce(public.my_signup('${id}', '${code}') ->> 'status', 'null');`;
const statusOf = (id: string, name: string) =>
  value(`select status || '/' || coalesce(withdrawn_by, '-') from public.registrations where event_id = '${id}' and name = '${name}'`);

describe("sign-up code races on a real Postgres server", { skip: !NAMED && !BIN && "set RUNOUT_PG_BIN (or RUNOUT_TEST_PG) to run these" }, () => {
  before(async () => {
    if (!NAMED && BIN) {
      cluster = startCluster(BIN);
      SERVER = `host=${cluster.dir} port=${cluster.port} user=postgres`;
      PSQL = `${BIN}/psql`;
    }
    // Never anything but a server on this machine: a socket, or the loopback address.
    const where = await psql("select coalesce(host(inet_server_addr()), 'socket')", "postgres");
    assert.equal(where.err, "", where.err);
    assert.ok(["socket", "127.0.0.1", "::1"].includes(where.out), `RUNOUT_TEST_PG points at ${where.out}, not this machine. Use a throwaway local server.`);
    const made = await psql(`create database ${DB};`, "postgres");
    assert.equal(made.err, "", made.err);
    const setUp = await psql(`${SUPABASE_SETUP}\n${MIGRATION}`);
    assert.equal(setUp.err, "", setUp.err);
  });

  after(async () => {
    if (cluster) cluster.stop();
    else if (SERVER) await psql(`drop database if exists ${DB} with (force);`, "postgres");
  });

  test("an old link used while the same player signs up again is refused and leaves the new spot alone", async () => {
    const id = await event(4);
    const oldCode = await value(`set role anon; ${signUp(id, "Ann", "416 555 0101")}`);
    assert.equal(await value(`set role anon; ${cancel(id, oldCode)}`), "withdrawn");

    // Ann signs up again and that transaction is still open (holding the
    // event's settings row) when the old link's cancel arrives.
    const again = psql(`begin; set local role anon;
      ${signUp(id, "Ann", "416 555 0101")}
      select pg_sleep(0.8);
      commit;`);
    const stale = anonAfter(300, cancel(id, oldCode));
    const [a, s] = await Promise.all([again, stale]);
    assert.equal(a.err, "", a.err);
    const newCode = a.out;
    assert.match(newCode, /^[0-9a-f]{32}$/);

    assert.match(s.err, BAD_LINK, `the old link is refused, not answered with ${s.out || "nothing"}`);
    assert.equal(await statusOf(id, "Ann"), "confirmed/-", "Ann keeps the spot she signed up for again");
    assert.equal(await value(`set role anon; ${mine(id, newCode)}`), "confirmed");
    assert.equal(await value(`set role anon; ${mine(id, oldCode)}`), "null");
  });

  test("the same link cancelled from three phones at once withdraws once and brings in one waiting player", async () => {
    const id = await event(1);
    const code = await value(`set role anon; ${signUp(id, "Ann", "416 555 0201")}`);
    await value(`set role anon; ${signUp(id, "Ben", "416 555 0202")} ${signUp(id, "Cy", "416 555 0203")}`);
    const runs = await Promise.all([0, 0, 0].map((ms) => anonAfter(ms, cancel(id, code))));
    for (const r of runs) {
      assert.equal(r.err, "", r.err);
      assert.equal(r.out, "withdrawn");
    }
    assert.equal(await statusOf(id, "Ann"), "withdrawn/player");
    assert.equal(await statusOf(id, "Ben"), "confirmed/-");
    assert.equal(await statusOf(id, "Cy"), "waitlisted/-");
  });

  test("a cancel arriving while someone signs up for the last spot takes its turn and the list stays in order", async () => {
    const id = await event(1);
    const code = await value(`set role anon; ${signUp(id, "Ann", "416 555 0301")}`);
    await value(`set role anon; ${signUp(id, "Ben", "416 555 0302")}`);
    const late = psql(`begin; set local role anon;
      select public.sign_up('${id}', 'Cy', '416 555 0303') ->> 'status';
      select pg_sleep(0.6);
      commit;`);
    const cancelling = anonAfter(200, cancel(id, code));
    const [l, c] = await Promise.all([late, cancelling]);
    assert.equal(l.err, "", l.err);
    assert.equal(c.err, "", c.err);
    assert.equal(c.out, "withdrawn");
    // Ben waited longer than Cy, so Ben gets Ann's spot.
    assert.equal(await statusOf(id, "Ben"), "confirmed/-");
    assert.equal(await statusOf(id, "Cy"), "waitlisted/-");
  });

  test("a cancel on a cancelled event moves the next person up, and after a reopen nobody new gets ahead of them", async () => {
    const id = await event(1);
    const save = (extra: object, version: number) => {
      const state = JSON.stringify({ id, name: "Race night", date: "2026-12-17", entryFee: 30, status: "setup", ...extra });
      return value(`set role anon; select public.save_tournament('${id}', '${KEY}', $j$${state}$j$::jsonb, '{}'::jsonb, ${version});`);
    };
    const ann = await value(`set role anon; ${signUp(id, "Ann", "416 555 0401")}`);
    await value(`set role anon; ${signUp(id, "Ben", "416 555 0402")}`);
    // The director calls the night off (#82): the `cancelled` field, which
    // 0010's trigger reads to refuse new places on the list.
    await save({ cancelled: { at: 1, reason: "Snow" } }, 1);
    if ((await value("select to_regproc('public.refuse_signup_when_cancelled') is not null")) === "t") {
      const refused = await psql(`set role anon; ${signUp(id, "Cy", "416 555 0403")}`);
      assert.match(refused.err, /this event was cancelled/, "0010 takes no sign-up while the event is cancelled");
    }
    assert.equal(await value(`set role anon; ${cancel(id, ann)}`), "withdrawn");
    assert.equal(await statusOf(id, "Ann"), "withdrawn/player");
    // Ben moves up now, as for a director's Remove: reopening promotes nobody.
    assert.equal(await statusOf(id, "Ben"), "confirmed/-");

    // The director reopens: a plain save without the field.
    await save({}, 2);
    assert.equal(await value(`set role anon; select public.sign_up('${id}', 'Dee', '416 555 0404') ->> 'status';`), "waitlisted");
    assert.equal(await statusOf(id, "Ben"), "confirmed/-", "Ben, first in line, keeps the spot");
    assert.equal(await value(`set role anon; select public.signup_info('${id}') ->> 'waitlisted';`), "1");
  });

  test("an old link used while the same player signs up again through the server's route is refused, and the link stays dead", async () => {
    const id = await event(4);
    const oldCode = await value(`set role anon; ${signUp(id, "Ann", "416 555 0101")}`);
    assert.equal(await value(`set role anon; ${cancel(id, oldCode)}`), "withdrawn");
    const annId = await value(`select id from public.registrations where event_id = '${id}' and name = 'Ann'`);

    // The route's rejoin (slice 3B, as runout_server): the event's settings row, then the
    // sign-up back on the list at the back of the line and its new code (0018), held open
    // when the old link arrives.
    const again = psql(`begin; set local role runout_server;
      select 1 from public.signup_settings where event_id = '${id}' for update;
      update public.registrations set status = 'confirmed', created_at = clock_timestamp() where id = '${annId}' and status = 'withdrawn';
      select 'code:' || public.server_signup_code('${annId}');
      select pg_sleep(0.8);
      commit;`);
    const stale = anonAfter(300, cancel(id, oldCode));
    const [a, s] = await Promise.all([again, stale]);
    assert.equal(a.err, "", a.err);
    assert.match(s.err, BAD_LINK, `the old link is refused, not answered with ${s.out || "nothing"}`);
    assert.equal(await statusOf(id, "Ann"), "confirmed/-", "Ann keeps the spot she signed up for again");
    assert.equal(await value(`set role anon; ${mine(id, oldCode)}`), "null");
    // The route's new code works on the old path's functions, as sign_up's does.
    const newCode = /code:([0-9a-f]{32})/.exec(a.out)?.[1] ?? "";
    assert.match(newCode, /^[0-9a-f]{32}$/, a.out);
    assert.equal(await value(`set role anon; ${mine(id, newCode)}`), "confirmed");
    assert.equal(await value(`set role anon; ${cancel(id, newCode)}`), "withdrawn");
    assert.equal(await statusOf(id, "Ann"), "withdrawn/player");
  });

  test("the server's login gets a code only for a sign-up written in its own transaction, also on Postgres 16", async () => {
    const id = await event(4);
    const code = await value(`set role anon; ${signUp(id, "Ann", "416 555 0101")}`);
    const annId = await value(`select id from public.registrations where event_id = '${id}' and name = 'Ann'`);
    const other = await psql(`set role runout_server; select public.server_signup_code('${annId}');`);
    assert.match(other.err, /a code is given only to a sign-up made in this transaction/);
    assert.equal(await value(`set role anon; ${mine(id, code)}`), "confirmed", "Ann's link keeps working");
    // A new sign-up, written and given its code in one transaction, as the route does.
    const made = await psql(`begin; set local role runout_server;
      select 1 from public.signup_settings where event_id = '${id}' for update;
      insert into public.players (name, phone, phone_key) values ('Ben', '416 555 0102', '4165550102') returning id as pid \\gset
      insert into public.registrations (event_id, player_id, name, phone, status, created_at)
        values ('${id}', :'pid', 'Ben', '416 555 0102', 'confirmed', clock_timestamp()) returning id as rid \\gset
      select 'code:' || public.server_signup_code(:'rid');
      commit;`);
    assert.equal(made.err, "", made.err);
    const ben = /code:([0-9a-f]{32})/.exec(made.out)?.[1] ?? "";
    assert.equal(await value(`set role anon; ${mine(id, ben)}`), "confirmed");
  });
});
