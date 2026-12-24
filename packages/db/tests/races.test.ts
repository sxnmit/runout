// Real races for 0006_venue_sessions.sql, on a real Postgres with two (or
// three) connections at once: PGlite is one connection, so the other tests
// can only check that the locks are taken. Here one connection holds a lock
// in an open transaction, the other is seen waiting on it in pg_stat_activity,
// and then the first commits and the second's answer is checked.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (initdb, pg_ctl,
// psql), for example /usr/lib/postgresql/16/bin. It makes a throwaway cluster
// (src/cluster.ts) and removes it afterwards. CI's races job sets it.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { startCluster, supabaseLike, type Cluster } from "../src/cluster.ts";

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

let cluster: Cluster | null = null;
let databases = 0;

before(async () => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  // The same Supabase stand-in as freshDatabase in src/local.ts, then every migration and a hall.
  cluster.psqlFile("base", supabaseLike(`
    insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${DEE}'), ('${EVE}');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Ann''s Hall', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values ('${VENUE}', '${ANN}', 'owner'), ('${VENUE}', '${CAL}', 'staff'), ('${VENUE}', '${DEE}', 'manager');
    insert into venue.tables (id, venue_id, number) values ('${TABLE1}', '${VENUE}', 1), ('${TABLE2}', '${VENUE}', 2);
    insert into venue.rates (id, venue_id, label, hourly_cents) values ('${RATE}', '${VENUE}', 'Standard', 1500);
  `));
});

after(() => cluster?.stop());

type Result = { ok: boolean; out: string; error: string };

/** One psql connection, fed one statement at a time. */
class Connection {
  private proc: ChildProcessWithoutNullStreams;
  private buffer = "";
  private count = 0;
  private waiting = new Map<number, (r: Result) => void>();
  pid = 0;

  constructor(database: string) {
    const { bin, dir, port } = cluster as Cluster;
    this.proc = spawn(`${bin}/psql`, ["-X", "-q", "-A", "-t", "-h", dir, "-p", String(port), "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=0"]);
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
  cluster?.createDatabase(database, "base");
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
  return { database, connections, watcher, blocked, close };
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

const TAB_CLOSED_ON_MOVE = 'The tab "Sam" is closed, so there is no table time to move. Start the table on a new tab instead.';

test("race: moving players and closing their tab at once never deadlocks (#132)", { skip }, async () => {
  const { connections: [mover, closer], watcher, blocked, close } = await hall(CAL, DEE);
  const running = () => watcher.run("select count(*) from venue.sessions where table_id is not null and ended_at is null");
  const start = async () => {
    const id = await mover.run(`select venue.start_session('${TABLE1}', '${RATE}', 'Sam')`);
    return { id, tab: await watcher.run(`select tab_id from venue.sessions where id = '${id}'`) };
  };

  // The close goes first: the move waits on the tab, then says the tab is closed.
  let s = await start();
  await closer.run("begin");
  await closer.run(`select venue.end_session('${s.tab}')`);
  const late = mover.send(`select venue.move_session('${s.id}', '${TABLE2}')`);
  await blocked(mover);
  await closer.run("commit");
  assert.deepEqual(await late, { ok: false, out: "", error: TAB_CLOSED_ON_MOVE });
  assert.equal(await running(), "0");

  // The move goes first: the close waits, then ends the new table time with the tab.
  s = await start();
  await mover.run("begin");
  const moved = await mover.run(`select venue.move_session('${s.id}', '${TABLE2}')`);
  const closing = closer.send(`select venue.end_session('${s.tab}')`);
  await blocked(closer);
  await mover.run("commit");
  assert.equal((await closing).ok, true);
  assert.equal(await watcher.run(`select ended_at is not null from venue.sessions where id = '${moved}'`), "t", "no clock left running on a closed tab");
  assert.equal(await running(), "0");

  // Backend QA's repro: the closer already holds the tab's row when the move
  // arrives, then closes it. The move waits on the tab, not on the table time,
  // so the close goes through and the move is refused in words.
  s = await start();
  await closer.run("begin");
  await closer.run(`update venue.sessions set label = 'Sam' where id = '${s.tab}'`);
  const waiting = mover.send(`select venue.move_session('${s.id}', '${TABLE2}')`);
  await blocked(mover);
  assert.equal((await closer.send(`select venue.end_session('${s.tab}')`)).ok, true);
  await closer.run("commit");
  assert.deepEqual(await waiting, { ok: false, out: "", error: TAB_CLOSED_ON_MOVE });
  assert.equal(await running(), "0");

  // And fired together, over and over: each side either goes through or gets a
  // plain refusal, never "deadlock detected", and no clock runs on a closed tab.
  const rounds = 150;
  const refusals = new Set<string>();
  for (let i = 0; i < rounds; i++) {
    s = await start();
    const [m, c] = await Promise.all([mover.send(`select venue.move_session('${s.id}', '${TABLE2}')`), closer.send(`select venue.end_session('${s.tab}')`)]);
    assert.equal(c.ok, true, `round ${i}: the close went through (${c.error})`);
    if (!m.ok) refusals.add(m.error);
    assert.doesNotMatch(`${m.error} ${c.error}`, /deadlock/, `round ${i}`);
    assert.equal(await running(), "0", `round ${i}: no clock left running on a closed tab`);
  }
  assert.ok([...refusals].every((e) => e === TAB_CLOSED_ON_MOVE || e === "This session has already ended. Start a table on its tab instead."), [...refusals].join(" | "));
  close();
});

test("race: deleting a rate while a start or a move on it is in flight gives a plain error (#133)", { skip }, async () => {
  const { connections: [staff, manager], watcher, blocked, close } = await hall(CAL, DEE);
  const addBox = () => watcher.run(`insert into venue.rates (venue_id, label, hourly_cents) values ('${VENUE}', 'Bar box', 900) returning id`);
  const notFound = { ok: false, out: "", error: "That rate was not found. Pick one of this venue's rates." };

  // The delete goes first: the start waits on the rate, then sees it gone.
  let box = await addBox();
  await manager.run("begin");
  await manager.run(`delete from venue.rates where id = '${box}'`);
  const start = staff.send(`select venue.start_session('${TABLE1}', '${box}', 'Sam')`);
  await blocked(staff);
  await manager.run("commit");
  assert.deepEqual(await start, notFound);
  assert.equal(await watcher.run("select count(*) from venue.sessions"), "0", "no stray tab");

  // The same for a move: refused in words, and the old clock runs on.
  box = await addBox();
  const sam = await staff.run(`select venue.start_session('${TABLE1}', '${RATE}', 'Sam')`);
  await manager.run("begin");
  await manager.run(`delete from venue.rates where id = '${box}'`);
  const move = staff.send(`select venue.move_session('${sam}', '${TABLE2}', '${box}')`);
  await blocked(staff);
  await manager.run("commit");
  assert.deepEqual(await move, notFound);
  assert.equal(await watcher.run(`select ended_at is null from venue.sessions where id = '${sam}'`), "t");

  // A move off a rate that is being deleted: the move waits for the delete
  // (rate before table time), then finds the rate gone. No deadlock.
  box = await addBox();
  const kim = await staff.run(`select venue.start_session('${TABLE2}', '${box}', 'Kim')`);
  await manager.run("begin");
  await manager.run(`delete from venue.rates where id = '${box}'`);
  const moveOff = staff.send(`select venue.move_session('${kim}', '${TABLE1}')`);
  const r = await Promise.race([moveOff, new Promise<Result>((resolve) => setTimeout(() => resolve({ ok: true, out: "pending", error: "" }), 300))]);
  assert.equal(r.out, "pending", "the move waits for the delete");
  await manager.run("commit");
  assert.deepEqual(await moveOff, { ok: false, out: "", error: "Table 1 already has a session running. End it before starting a new one." });
  await staff.run(`select venue.end_session('${sam}')`);
  assert.deepEqual(await staff.send(`select venue.move_session('${kim}', '${TABLE1}')`), { ok: false, out: "", error: "Pick a rate for table 1." });
  assert.equal(await watcher.run(`select hourly_cents || ' ' || (rate_id is null) from venue.sessions where id = '${kim}'`), "900 true", "the price stays when the rate goes");

  // The start goes first: the delete waits for it, then clears the rate and keeps the price.
  box = await addBox();
  await staff.run("begin");
  const pat = await staff.run(`select venue.start_session('${TABLE1}', '${box}', 'Pat')`);
  const del = manager.send(`delete from venue.rates where id = '${box}'`);
  await blocked(manager);
  await staff.run("commit");
  assert.equal((await del).ok, true);
  assert.equal(await watcher.run(`select hourly_cents || ' ' || (rate_id is null) from venue.sessions where id = '${pat}'`), "900 true");
  close();
});

test("real Postgres: the public and a signed-in player can read tournaments but never write or lock it directly; the app's functions and the server still can", { skip }, async () => {
  // 0008 takes back everything Supabase's default grants gave anon and authenticated on
  // public.tournaments except select. PGlite checks this in db.test.ts; here it is the real engine.
  const { database, connections: [player], watcher, close } = await hall(EVE);
  const anon = new Connection(database);
  await anon.run("set role anon");
  const server = new Connection(database);
  await server.run("set role runout_server");
  // Close every connection even when an assert fails, or the run hangs with the cluster up.
  try {
    const id = "grants08";
    const key = "k".repeat(24);
    const save = async (c: Connection, n: string, rev: number) =>
      JSON.parse(await c.run(`select public.save_tournament('${id}', '${key}', '{"id":"${id}","n":"${n}"}'::jsonb, '{}'::jsonb, ${rev})`));
    assert.deepEqual(await save(anon, "made", 0), { status: "saved", rev: 1 }, "a save as anon still goes through save_tournament");

    const denied = { ok: false, out: "", error: "permission denied for table tournaments" };
    for (const [who, c] of [["anon", anon], ["player", player]] as const) {
      assert.equal(await c.run(`select state ->> 'n' from public.tournaments where id = '${id}'`), "made", `${who} reads`);
      assert.deepEqual(await c.send("insert into public.tournaments (id, state) values ('sneaky08', '{}')"), denied, `${who} insert`);
      assert.deepEqual(await c.send(`update public.tournaments set state = '{}' where id = '${id}'`), denied, `${who} update`);
      assert.deepEqual(await c.send(`delete from public.tournaments where id = '${id}'`), denied, `${who} delete`);
      assert.deepEqual(await c.send("truncate public.tournaments cascade"), denied, `${who} truncate`);
      assert.deepEqual(await c.send(`select 1 from public.tournaments where id = '${id}' for update`), denied, `${who} lock for update`);
      assert.deepEqual(await c.send(`select 1 from public.tournaments where id = '${id}' for share`), denied, `${who} lock for share`);
    }
    assert.equal(await watcher.run(`select state ->> 'n' || ' ' || rev from public.tournaments where id = '${id}'`), "made 1");
    assert.equal(await watcher.run("select count(*) from public.tournaments where id = 'sneaky08'"), "0");

    // While a save holds the row, a direct lock attempt is refused at once rather than queueing behind it.
    await player.run("begin");
    assert.deepEqual(await save(player, "player", 1), { status: "saved", rev: 2 }, "a signed-in player saves through the function too");
    assert.deepEqual(await anon.send(`select 1 from public.tournaments where id = '${id}' for update`), denied, "refused, not waiting");
    await player.run("commit");

    // The server role keeps exactly 0012's grants: it updates a save's columns, nothing more.
    await server.run(`update public.tournaments set state = '{"id":"${id}","n":"server"}', rev = 3, updated_at = now() where id = '${id}'`);
    assert.equal(await watcher.run(`select state ->> 'n' || ' ' || rev from public.tournaments where id = '${id}'`), "server 3");
    assert.deepEqual(await server.send(`delete from public.tournaments where id = '${id}'`), denied, "the server role never deletes directly");

    // Deleting goes through delete_event, which still works as anon.
    await anon.run(`select public.delete_event('${id}', '${key}')`);
    assert.equal(await watcher.run(`select count(*) from public.tournaments where id = '${id}'`), "0");
  } finally {
    anon.close();
    server.close();
    close();
  }
});
