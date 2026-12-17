// A burst of sign-ups and director changes for one event with the database
// some way off (issue #222 item 1), on a real Postgres 16, every caller with
// its own server connection, connected as runout_server the way the deployed
// server is. Each connection goes through a proxy that holds every packet for
// half the round trip each way, so a statement costs what it costs from a
// Vercel function to a pooler that far away.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. Unlike the other race files there
// is no holder connection: the burst is the race, as Backend QA ran it on PRs
// #221 and #225 (30 sign-ups, 6 removals, 2 restores and 2 cap changes at
// once). Before the fix, at 10 ms most director changes and some sign-ups got
// 503 unavailable: they waited longer than the 2-second lock_timeout behind
// callers that held the event's lock for several round trips each.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import type { SignupInput } from "@runout/domain/signup";
import { handle } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike("alter role runout_server login;"));
});

after(() => cluster?.stop());

/**
 * A TCP proxy to the cluster's socket that adds `rtt` milliseconds to every
 * round trip: each chunk waits half of it on the way in and half on the way
 * out. Chunks keep their order (Node runs timers of the same length in the
 * order they were set).
 */
async function latencyProxy(rtt: number): Promise<{ port: number; close(): Promise<void> }> {
  const { dir, port } = cluster as Cluster;
  const half = rtt / 2;
  const sockets = new Set<Socket>();
  const forward = (from: Socket, to: Socket) => {
    from.on("data", (chunk) => setTimeout(() => to.writable && to.write(chunk), half));
    from.on("end", () => setTimeout(() => to.end(), half));
    from.on("error", () => to.destroy());
    from.on("close", () => setTimeout(() => to.destroy(), half));
  };
  const server: Server = createServer((client) => {
    const db = createConnection(`${dir}/.s.PGSQL.${port}`);
    client.setNoDelay(true);
    sockets.add(client).add(db);
    forward(client, db);
    forward(db, client);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });
const phoneOf = (i: number) => `416-555-${String(1000 + i).padStart(4, "0")}`;

type Answer = { status: number; ms: number; body: { data?: unknown; error?: { code: string; message: string } } };

/** A fresh database and `count` callers, each with its own server connection through a proxy `rtt` ms away. */
async function arena(count: number, rtt: number) {
  const { dir, port } = cluster as Cluster;
  const database = `signup_burst_${++databases}`;
  cluster?.createDatabase(database, "base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const proxy = await latencyProxy(rtt);
  const stores = Array.from({ length: count }, () => postgresStore({ host: "127.0.0.1", port: proxy.port, user: "runout_server", database }));
  const call = async (caller: number, method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Answer> => {
    const started = Date.now();
    const response = await handle(
      new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
      { store: stores[caller], limits: { secret: LIMITS_SECRET } },
    );
    return { status: response.status, ms: Date.now() - started, body: (await response.json()) as Answer["body"] };
  };
  /** A player signs up through the route, from their own address. */
  const join = (caller: number, id: string, p: SignupInput) => call(caller, "POST", `/api/v1/events/${id}/signups`, p, { "x-real-ip": `192.0.2.${caller + 1}` });
  /** The director, with the key, from the venue's address. */
  const director = () => ({ authorization: `Bearer ${KEY}`, "x-real-ip": "198.51.100.7" });
  const setStatus = (caller: number, id: string, registrationId: string, status: string) =>
    call(caller, "PATCH", `/api/v1/events/${id}/signups/${registrationId}`, { status }, director());
  const setSettings = (caller: number, id: string, open: boolean, cap: number | null) =>
    call(caller, "PUT", `/api/v1/events/${id}/signup-settings`, { open, cap }, director());
  /** An event saved by its director with sign-ups open, the old way, straight to the database (setup is not timed). */
  const event = async (id: string, cap: number) =>
    admin.begin(async (tx) => {
      await tx`set local role anon`;
      const state = { id, name: "Burst night", status: "setup", updatedAt: 1 };
      await tx`select public.save_tournament(${id}, ${KEY}, ${tx.json(state)}, ${tx.json(state)}, 0)`;
      await tx`select public.set_signup(${id}, ${KEY}, true, ${cap})`;
    });
  const line = async (id: string) =>
    admin<{ id: string; phone: string; status: string }[]>`
      select id, phone, status from public.registrations where event_id = ${id} and source = 'signup' order by created_at, id`;
  /** Every caller's connection made, as on a server instance that has answered before. */
  const warm = () => Promise.all(stores.map((s) => s.readRev("warm-up")));
  const close = async () => {
    await admin.end();
    await proxy.close();
  };
  return { admin, join, setStatus, setSettings, event, line, warm, close };
}

/** How many of `answers` are 200, the slowest, and what the others were, for the message. */
const tally = (answers: Answer[]) => ({
  ok: answers.filter((a) => a.status === 200).length,
  slowest: Math.max(...answers.map((a) => a.ms)),
  other: answers.filter((a) => a.status !== 200).map((a) => `${a.status} ${a.body.error?.code}`),
});

for (const rtt of [10, 20, 40]) {
  test(`race at ${rtt} ms from the database: 30 sign-ups, 6 removals, 2 restores and 2 cap changes at once all succeed`, { skip }, async () => {
    const { admin, join, setStatus, setSettings, event, line, warm, close } = await arena(40, rtt);
    try {
      const id = `burst${String(rtt).padStart(3, "0")}`;
      await event(id, 12);
      // 14 in already (12 confirmed, 2 waiting), then 2 of the confirmed removed (the 2 waiting move up), to be restored in the burst.
      for (let i = 0; i < 14; i++) assert.equal((await join(i, id, player(`Early ${i}`, phoneOf(i)))).status, 200);
      const early = await line(id);
      for (const r of early.slice(10, 12)) assert.equal((await setStatus(0, id, r.id, "withdrawn")).status, 200);
      const confirmed = (await line(id)).filter((r) => r.status === "confirmed");
      assert.equal(confirmed.length, 12);
      await warm();

      const started = Date.now();
      const signups = Array.from({ length: 30 }, (_, i) => join(i, id, player(`Late ${i}`, phoneOf(100 + i))));
      const changes = [
        ...confirmed.slice(0, 6).map((r, i) => setStatus(30 + i, id, r.id, "withdrawn")),
        ...early.slice(10, 12).map((r, i) => setStatus(36 + i, id, r.id, "waitlisted")),
        setSettings(38, id, true, 14),
        setSettings(39, id, true, 16),
      ];
      const joined = await Promise.all(signups);
      const changed = await Promise.all(changes);
      const took = Date.now() - started;

      const s = tally(joined);
      const d = tally(changed);
      const summary =
        `at ${rtt} ms: sign-ups ${s.ok}/30 ok (slowest ${s.slowest} ms), director changes ${d.ok}/10 ok (slowest ${d.slowest} ms), ` +
        `${took} ms in all; others: ${[...s.other, ...d.other].join(", ") || "none"}`;
      console.log(summary);
      assert.equal(s.ok, 30, summary);
      assert.equal(d.ok, 10, summary);

      // Nothing half done, and the rules still hold after the burst.
      const rows = await line(id);
      assert.equal(rows.length, 44, "14 early and 30 late sign-ups, one row each");
      assert.equal(new Set(rows.map((r) => r.phone)).size, 44);
      const withdrawn = rows.filter((r) => r.status === "withdrawn").map((r) => r.id);
      const removed = confirmed.slice(0, 6).map((r) => r.id);
      assert.deepEqual(withdrawn.sort(), removed.sort(), "the 6 removed are out, the 2 restored are back");
      const nowConfirmed = rows.filter((r) => r.status === "confirmed").length;
      const waiting = rows.filter((r) => r.status === "waitlisted").length;
      assert.ok(nowConfirmed <= 16, `never more than the highest cap confirmed (${nowConfirmed})`);
      const [{ cap }] = await admin<{ cap: number }[]>`select cap from public.signup_settings where event_id = ${id}`;
      assert.ok(cap === 14 || cap === 16, `one of the two cap changes is the last (${cap})`);
      if (waiting > 0) assert.ok(nowConfirmed >= cap, `nobody waits while a spot is free (${nowConfirmed} confirmed, ${waiting} waiting, cap ${cap})`);
    } finally {
      await close();
    }
  });
}

test("race: a write that fails in the last round trip commits nothing, and the connection is clean for the next sign-up", { skip }, async () => {
  const { admin, join, event, line, close } = await arena(1, 10);
  const { dir, port } = cluster as Cluster;
  try {
    await event("burst900", 12);
    // The same server connection the route uses, driven straight: the player is added, then the sign-up fails (a NUL in the Fargo ID).
    const store = postgresStore({ host: dir, port, user: "runout_server", database: `signup_burst_${databases}` });
    const person = { name: "Ann", phone: "416-555-0101", phoneKey: "4165550101", email: null, fargoId: "1\u0000", fargoRating: null, skill: null };
    await assert.rejects(
      store.withSignupLocked("burst900", person.phoneKey, (_row, write) => write.add(person, "confirmed")),
      (e: unknown) => (e as { code?: string }).code === "22021",
    );
    const [{ players }] = await admin<{ players: number }[]>`select count(*)::int as players from public.players where phone_key = '4165550101'`;
    assert.equal(players, 0, "the player added in the same round trip was rolled back with the sign-up");
    assert.equal((await line("burst900")).length, 0);
    // Nothing is left open on the server's connections, and the next sign-up on the same store goes through.
    // Since #137 the sign-up answers its private code.
    assert.match(String(await store.withSignupLocked("burst900", person.phoneKey, (_row, write) => write.add({ ...person, fargoId: null }, "confirmed"))), /^[0-9a-f]{32}$/);
    const open = await admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where usename = 'runout_server' and state like 'idle in transaction%'`;
    assert.equal(open[0].n, 0);
    assert.equal((await join(0, "burst900", player("Bo", "416-555-0102"))).status, 200);
    assert.deepEqual((await line("burst900")).map((r) => r.status), ["confirmed", "confirmed"]);
  } finally {
    await close();
  }
});
