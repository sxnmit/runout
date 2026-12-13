// Real races for 0006_venue_sessions.sql, on a real Postgres with two (or
// three) connections at once: PGlite is one connection, so the other tests
// can only check that the locks are taken. Here one connection holds a lock
// in an open transaction, the other is seen waiting on it in pg_stat_activity,
// and then the first commits and the second's answer is checked.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (initdb, pg_ctl,
// psql), for example /usr/lib/postgresql/16/bin. It makes a throwaway cluster
// in the system's temp folder that listens on a Unix socket only, and removes
// it afterwards. CI doesn't set it.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, chownSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATION } from "../src/local.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const VENUE = "10000000-0000-4000-8000-000000000001";
const TABLE1 = "20000000-0000-4000-8000-000000000001";
const TABLE2 = "20000000-0000-4000-8000-000000000002";
const RATE = "30000000-0000-4000-8000-000000000001";
const ANN = "00000000-0000-4000-8000-00000000000a"; // owner
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff
const DEE = "00000000-0000-4000-8000-00000000000d"; // manager
const EVE = "00000000-0000-4000-8000-00000000000e"; // on no staff

let dir = "";
let port = 0;
let databases = 0;

/** Runs a program as the cluster's owner: Postgres refuses to run as root. */
function asClusterOwner(program: string, args: string[]) {
  const root = process.getuid?.() === 0;
  return execFileSync(root ? "runuser" : program, root ? ["-u", "nobody", "--", program, ...args] : args, { stdio: "pipe" });
}

function psqlFile(database: string, sql: string) {
  const file = join(dir, `script-${Date.now()}-${Math.random()}.sql`);
  writeFileSync(file, sql);
  execFileSync(`${BIN}/psql`, ["-X", "-q", "-h", dir, "-p", String(port), "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-f", file], { stdio: "pipe" });
}

before(async () => {
  if (!BIN) return;
  dir = mkdtempSync(join(tmpdir(), "runout-races-"));
  if (process.getuid?.() === 0) chownSync(dir, 65534, 65534);
  chmodSync(dir, 0o777);
  port = 50000 + Math.floor(Math.random() * 10000);
  asClusterOwner(`${BIN}/initdb`, ["-D", join(dir, "data"), "-U", "postgres", "-A", "trust"]);
  asClusterOwner(`${BIN}/pg_ctl`, ["-D", join(dir, "data"), "-o", `-c listen_addresses='' -k ${dir} -p ${port}`, "-l", join(dir, "log"), "-w", "start"]);
  execFileSync(`${BIN}/psql`, ["-X", "-q", "-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres", "-c", "create database base"]);
  // The same Supabase stand-in as freshDatabase in src/local.ts, then every migration and a hall.
  psqlFile("base", `
    create role anon nologin;
    create role authenticated nologin;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to anon, authenticated;
    ${MIGRATION}
    insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${DEE}'), ('${EVE}');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Ann''s Hall', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values ('${VENUE}', '${ANN}', 'owner'), ('${VENUE}', '${CAL}', 'staff'), ('${VENUE}', '${DEE}', 'manager');
    insert into venue.tables (id, venue_id, number) values ('${TABLE1}', '${VENUE}', 1), ('${TABLE2}', '${VENUE}', 2);
    insert into venue.rates (id, venue_id, label, hourly_cents) values ('${RATE}', '${VENUE}', 'Standard', 1500);
  `);
});

after(() => {
  if (!BIN || !dir) return;
  try {
    asClusterOwner(`${BIN}/pg_ctl`, ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Result = { ok: boolean; out: string; error: string };

/** One psql connection, fed one statement at a time. */
class Connection {
  private proc: ChildProcessWithoutNullStreams;
  private buffer = "";
  private count = 0;
  private waiting = new Map<number, (r: Result) => void>();
  pid = 0;

  constructor(database: string) {
    this.proc = spawn(`${BIN}/psql`, ["-X", "-q", "-A", "-t", "-h", dir, "-p", String(port), "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=0"]);
    this.proc.stderr.on("data", () => {});
    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString();
      for (;;) {
        const m = /__END(\d+)__ (true|false) ?(.*)\n/.exec(this.buffer);
        if (!m) return;
        const out = this.buffer.slice(0, m.index).trim();
        this.buffer = this.buffer.slice(m.index + m[0].length);
        this.waiting.get(Number(m[1]))?.({ ok: m[2] === "false", out, error: m[2] === "true" ? m[3] : "" });
        this.waiting.delete(Number(m[1]));
      }
    });
  }

  /** Sends one statement; resolves when it finishes, with its output or error. */
  send(sql: string): Promise<Result> {
    const n = ++this.count;
    const done = new Promise<Result>((resolve) => this.waiting.set(n, resolve));
    this.proc.stdin.write(`${sql.replace(/;?\s*$/, ";")}\n\\echo __END${n}__ :ERROR :LAST_ERROR_MESSAGE\n`);
    return done;
  }

  /** Sends one statement that must succeed, and returns its output. */
  async run(sql: string) {
    const r = await this.send(sql);
    assert.ok(r.ok, `${sql}: ${r.error}`);
    return r.out;
  }

  async signIn(user: string) {
    this.pid = Number(await this.run("select pg_backend_pid()"));
    await this.run(`select set_config('request.jwt.claim.sub', '${user}', false)`);
    await this.run("set role authenticated");
  }

  close() {
    this.proc.stdin.end();
  }
}

/** A fresh copy of the hall, and connections signed in as these users plus one watcher. */
async function hall(...users: string[]) {
  const database = `race_${++databases}`;
  execFileSync(`${BIN}/psql`, ["-X", "-q", "-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres", "-c", `create database ${database} template base`]);
  const watcher = new Connection(database);
  const connections: Connection[] = [];
  for (const user of users) {
    const c = new Connection(database);
    await c.signIn(user);
    connections.push(c);
  }
  /** Waits until this connection is waiting on a lock, or fails after 5 seconds. */
  const blocked = async (c: Connection) => {
    for (let i = 0; i < 100; i++) {
      if ((await watcher.run(`select wait_event_type = 'Lock' from pg_stat_activity where pid = ${c.pid}`)) === "t") return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`connection ${c.pid} never waited on a lock`);
  };
  const close = () => [watcher, ...connections].forEach((c) => c.close());
  return { connections, watcher, blocked, close };
}

const settled = (p: Promise<Result>) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 300))]);

test("race: two starts on one table at once, the second waits and gets a plain error", { skip }, async () => {
  const { connections: [a, b], watcher, blocked, close } = await hall(CAL, DEE);
  await a.run("begin");
  await a.run(`select venue.start_session('${TABLE1}', '${RATE}', 'A')`);
  await b.run("begin");
  const second = b.send(`select venue.start_session('${TABLE1}', '${RATE}', 'B')`);
  await blocked(b);
  await a.run("commit");
  assert.deepEqual(await second, { ok: false, out: "", error: "Table 1 already has a session running. End it before starting a new one." });
  await b.run("rollback");
  assert.equal(await watcher.run("select string_agg(label, ',' order by label) from venue.sessions where ended_at is null"), "A,A", "A's table time and A's tab, and nothing of B's");

  // Under repeatable read the waiting start's snapshot misses the winner, so
  // the unique index stops it, and start_session turns that into a plain error.
  await a.run(`select venue.end_session(id) from venue.sessions where table_id = '${TABLE1}' and ended_at is null`);
  await a.run("begin");
  await a.run(`select venue.start_session('${TABLE1}', '${RATE}', 'A2')`);
  await b.run("begin isolation level repeatable read");
  await b.run("select count(*) from venue.sessions");
  const late = b.send(`select venue.start_session('${TABLE1}', '${RATE}', 'B2')`);
  await blocked(b);
  await a.run("commit");
  assert.deepEqual(await late, { ok: false, out: "", error: "That table already has a session running. End it before starting a new one." });
  await b.run("rollback");
  assert.equal(await watcher.run(`select count(*) from venue.sessions where table_id = '${TABLE1}' and ended_at is null`), "1");
  close();
});

test("race: two ends of one session at once, the second waits and is refused", { skip }, async () => {
  const { connections: [a, b], watcher, blocked, close } = await hall(CAL, DEE);
  const id = await a.run(`select venue.start_session('${TABLE1}', '${RATE}')`);
  await a.run("begin");
  await a.run(`select venue.end_session('${id}')`);
  const second = b.send(`select venue.end_session('${id}')`);
  await blocked(b);
  await a.run("commit");
  assert.deepEqual(await second, { ok: false, out: "", error: "This session has already ended." });
  assert.equal(await watcher.run(`select closed_by from venue.sessions where id = '${id}'`), CAL, "the first end stands");
  close();
});

test("race: a currency change and a new tab at once never leave a tab in the old currency", { skip }, async () => {
  const { connections: [manager, bar], watcher, blocked, close } = await hall(DEE, CAL);
  await manager.run(`delete from venue.rates where id = '${RATE}'`);

  // The change goes first: the tab waits for it, then takes the new currency.
  await manager.run("begin");
  await manager.run(`update venue.venues set currency = 'USD' where id = '${VENUE}'`);
  const tab = bar.send(`select venue.start_tab('${VENUE}', 'Bar')`);
  await blocked(bar);
  await manager.run("commit");
  const id = (await tab).out;
  assert.equal(await watcher.run(`select s.currency || ' ' || v.currency from venue.sessions s join venue.venues v on v.id = s.venue_id where s.id = '${id}'`), "USD USD");

  // The tab goes first: the change waits for it, then sees it and is refused.
  await bar.run(`select venue.end_session('${id}')`);
  await bar.run("begin");
  await bar.run(`select venue.start_tab('${VENUE}', 'Bar 2')`);
  const change = manager.send(`update venue.venues set currency = 'CAD' where id = '${VENUE}'`);
  await blocked(manager);
  await bar.run("commit");
  assert.deepEqual(await change, { ok: false, out: "", error: "This venue has sessions or tabs open in USD. End them before changing its currency." });
  close();
});

test("race: someone off the staff doesn't wait on a table another venue's staff hold", { skip }, async () => {
  const { connections: [staff, outsider], close } = await hall(CAL, EVE);
  await staff.run("begin");
  await staff.run(`select venue.start_session('${TABLE1}', '${RATE}')`);
  const attempt = outsider.send(`select venue.start_session('${TABLE1}', '${RATE}')`);
  assert.equal(await settled(attempt), true, "answered at once, without waiting on the table's lock");
  assert.deepEqual(await attempt, { ok: false, out: "", error: "That table was not found." });
  await staff.run("rollback");
  close();
});

test("race: closing a tab and starting a table on it at once", { skip }, async () => {
  const { connections: [a, b], watcher, blocked, close } = await hall(CAL, DEE);
  const tab = await a.run(`select venue.start_tab('${VENUE}', 'Jordan')`);

  // The close goes first: the start waits, then sees the tab closed.
  await a.run("begin");
  await a.run(`select venue.end_session('${tab}')`);
  const start = b.send(`select venue.start_session('${TABLE1}', '${RATE}', null, '${tab}')`);
  await blocked(b);
  await a.run("commit");
  assert.deepEqual(await start, { ok: false, out: "", error: 'The tab "Jordan" is closed. Pick an open tab, or start the table on a new one.' });

  // The start goes first: the close waits, then ends that table time with the tab.
  const tab2 = await a.run(`select venue.start_tab('${VENUE}', 'Sky')`);
  await b.run("begin");
  const play = await b.run(`select venue.start_session('${TABLE1}', '${RATE}', null, '${tab2}')`);
  const close2 = a.send(`select venue.end_session('${tab2}')`);
  await blocked(a);
  await b.run("commit");
  assert.equal((await close2).ok, true);
  assert.equal(await watcher.run(`select ended_at is not null from venue.sessions where id = '${play}'`), "t", "no clock left running on a closed tab");
  close();
});

test("race: taking a table out of service while a start on it is in flight", { skip }, async () => {
  const { connections: [staff, manager], watcher, blocked, close } = await hall(CAL, DEE);
  await staff.run("begin");
  await staff.run(`select venue.start_session('${TABLE2}', '${RATE}')`);
  const change = manager.send(`update venue.tables set status = 'maintenance' where id = '${TABLE2}'`);
  await blocked(manager);
  await staff.run("commit");
  assert.deepEqual(await change, {
    ok: false,
    out: "",
    error: "Table 2 has a session running. End it or move it to another table before setting the table to maintenance.",
  });
  assert.equal(await watcher.run(`select status from venue.tables where id = '${TABLE2}'`), "available");
  close();
});
