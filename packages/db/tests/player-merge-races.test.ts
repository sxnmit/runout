// Real races for 0245_player_merge.sql (decision 0051), on a real Postgres with
// two connections at once: PGlite is one connection, so player-merge.test.ts
// can only check the rules in turn. Here a sign-up with the merged-away
// record's phone and an admin's merge happen at the same moment, in both
// orders: the sign-up always ends on the kept record, and a merge that would
// miss a sign-up made while it waited says "changed" and merges nothing.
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

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const DEE = "44444444-4444-4444-8444-444444444444";
const DEE_2 = "55555555-5555-4555-8555-555555555555";
const OLU = "66666666-6666-4666-8666-666666666666";
const VENUE = "99999999-9999-4999-8999-999999999999";

let cluster: Cluster | null = null;
let databases = 0;

before(async () => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike(`
    insert into auth.users (id) values ('${ADMIN}');
    insert into public.accounts (user_id, display_name) values ('${ADMIN}', 'Ada Admin');
    insert into public.account_roles (user_id, role) values ('${ADMIN}', 'admin');
    insert into public.tournaments (id, state) values ('night01', '{"name":"Friday 9-ball","status":"setup"}'), ('night02', '{"name":"Sunday 8-ball","status":"setup"}');
    insert into public.signup_settings (event_id, open) values ('night02', true);
    insert into public.players (id, name, phone, phone_key, created_at) values
      ('${DEE}', 'Dee Ray', '416 555 0104', '4165550104', '2026-12-01T11:00:00Z'),
      ('${DEE_2}', 'Deanna Ray', '647 555 0199', '6475550199', '2026-12-05T11:00:00Z'),
      ('${OLU}', 'Olu Ade', '416 555 0106', '4165550106', '2026-12-01T12:00:00Z');
    insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Shy Lounge', 'America/Toronto');
    insert into public.registrations (event_id, player_id, name, phone, status, source) values
      ('night01', '${DEE_2}', 'Deanna Ray', '647 555 0199', 'confirmed', 'signup');
  `));
});

after(() => cluster?.stop());

type Result = { ok: boolean; out: string; error: string };

/** One psql connection, fed one statement at a time (as in races.test.ts). */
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

  send(sql: string): Promise<Result> {
    const n = ++this.count;
    const done = new Promise<Result>((resolve) => this.waiting.set(n, resolve));
    this.proc.stdin.write(`${sql.replace(/;?\s*$/, ";")}\n\\echo __END${n}__ :ERROR :LAST_ERROR_MESSAGE\n`);
    return done;
  }

  async run(sql: string) {
    const r = await this.send(sql);
    assert.ok(r.ok, `${sql}: ${r.error}`);
    return r.out;
  }

  async as(role: string) {
    this.pid = Number(await this.run("select pg_backend_pid()"));
    await this.run(`set role ${role}`);
  }

  close() {
    this.proc.stdin.end();
  }
}

async function copy() {
  const database = `merge_${++databases}`;
  cluster?.createDatabase(database, "base");
  const watcher = new Connection(database);
  const admin = new Connection(database);
  const player = new Connection(database);
  await admin.as("runout_server");
  await player.as("anon");
  const blocked = async (c: Connection) => {
    for (let i = 0; i < 100; i++) {
      if ((await watcher.run(`select wait_event_type = 'Lock' from pg_stat_activity where pid = ${c.pid}`)) === "t") return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`connection ${c.pid} never waited on a lock`);
  };
  const token = () => watcher.run(`select public.admin_player_merge_plan('${DEE}', '${DEE_2}') ->> 'token'`);
  const server = new Connection(database);
  await server.as("runout_server");
  const close = () => [watcher, admin, player, server].forEach((c) => c.close());
  return { watcher, admin, player, server, blocked, token, close };
}

const SIGN_UP = "select public.register_player('night02', 'Deanna Ray', '647 555 0199') ->> 'status'";

test("race: a sign-up with the merged-away phone during a merge waits for it and lands on the kept record", { skip }, async () => {
  const t = await copy();
  try {
    const token = await t.token();
    await t.admin.run("begin");
    assert.equal(await t.admin.run(`select public.server_admin_player_merge('${ADMIN}', '${DEE}', '${DEE_2}', '${token}') ->> 'status'`), "merged");
    const signUp = t.player.send(SIGN_UP);
    await t.blocked(t.player);
    await t.admin.run("commit");
    assert.deepEqual(await signUp, { ok: true, out: "confirmed", error: "" });
    assert.equal(await t.watcher.run("select string_agg(player_id::text, ',') from public.registrations where event_id = 'night02'"), DEE, "on the kept record, not the pointer");
    assert.equal(await t.watcher.run(`select count(*) from public.registrations where player_id = '${DEE_2}'`), "0");
  } finally {
    t.close();
  }
});

test("race: a merge started while a sign-up for the record is open waits, then says changed and merges nothing; a new preview merges it all", { skip }, async () => {
  const t = await copy();
  try {
    const token = await t.token();
    await t.player.run("begin");
    assert.equal(await t.player.run(SIGN_UP), "confirmed");
    const merge = t.admin.send(`select public.server_admin_player_merge('${ADMIN}', '${DEE}', '${DEE_2}', '${token}') ->> 'status'`);
    await t.blocked(t.admin);
    await t.player.run("commit");
    assert.deepEqual(await merge, { ok: true, out: "changed", error: "" }, "the picture the admin saw missed the new sign-up");
    assert.equal(await t.watcher.run("select count(*) from public.players where merged_into is not null"), "0");
    const fresh = await t.token();
    assert.notEqual(fresh, token);
    assert.equal(await t.admin.run(`select public.server_admin_player_merge('${ADMIN}', '${DEE}', '${DEE_2}', '${fresh}') ->> 'status'`), "merged");
    assert.equal(await t.watcher.run(`select count(*) from public.registrations where player_id = '${DEE}'`), "2", "both of Deanna's sign-ups moved");
  } finally {
    t.close();
  }
});

test("race: a row aimed at the merged-away record while the merge runs (a rated match sent with ids read before it) waits and lands on the kept record", { skip }, async () => {
  const t = await copy();
  try {
    const token = await t.token();
    await t.admin.run("begin");
    assert.equal(await t.admin.run(`select public.server_admin_player_merge('${ADMIN}', '${DEE}', '${DEE_2}', '${token}') ->> 'status'`), "merged");
    // The server's own insert, as the rankings routes write one: it touches no players row before the trigger.
    const rated = t.server.send(
      `insert into public.rated_matches (played_at, venue_id, game_type, player_a, player_b, winner) values (now(), '${VENUE}', '8-ball', '${DEE_2}', '${OLU}', '${DEE_2}')`,
    );
    await t.blocked(t.server);
    await t.admin.run("commit");
    assert.deepEqual(await rated, { ok: true, out: "", error: "" });
    assert.equal(await t.watcher.run("select player_a::text || ',' || winner::text from public.rated_matches"), `${DEE},${DEE}`, "on the kept record, not the pointer");
  } finally {
    t.close();
  }
});
