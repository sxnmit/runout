// Real races for the director's sign-up routes (logic migration slice 4), on
// a real Postgres 16 with one connection per caller, connected as
// runout_server the way the deployed server is. PGlite is a single
// connection, so it cannot race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. As in signup-races.test.ts, a
// holder connection locks the event's sign-up settings row first, every
// caller is seen waiting on that lock, and then the holder lets go, so each
// race is certain rather than likely. Postgres does not promise which waiter
// goes first, so these assert only what the design guarantees.
//
// Test-only triggers (never in a migration) write down, after every statement
// that touches sign-ups, how many are confirmed, each move from the waiting
// list to confirmed, and each cap as it is written. They run as the database
// owner, so they see every row whoever made the change.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import type { SignupInput } from "@runout/domain/signup";
import { handle } from "../src/server/index.ts";
import type { SignupSummary } from "../src/contract.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);

const WATCH = `
  create table public.race_confirmed (seq serial primary key, event_id text, confirmed int);
  create table public.race_promoted (seq serial primary key, event_id text, registration_id uuid, how text);
  create table public.race_caps (seq serial primary key, event_id text, cap int);

  create function public.race_count() returns trigger language plpgsql security definer set search_path = public as $$
  begin
    insert into race_confirmed (event_id, confirmed)
      select event_id, count(*) filter (where status = 'confirmed') from registrations where source = 'signup' group by event_id;
    return null;
  end $$;
  create trigger race_count after insert or update on public.registrations
    for each statement execute function public.race_count();

  create function public.race_promote() returns trigger language plpgsql security definer set search_path = public as $$
  begin
    insert into race_promoted (event_id, registration_id, how) values (new.event_id, new.id, current_user);
    return null;
  end $$;
  create trigger race_promote after update on public.registrations
    for each row when (old.status = 'waitlisted' and new.status = 'confirmed') execute function public.race_promote();

  create function public.race_cap() returns trigger language plpgsql security definer set search_path = public as $$
  begin
    insert into race_caps (event_id, cap) values (new.event_id, new.cap);
    return null;
  end $$;
  create trigger race_cap after insert or update on public.signup_settings
    for each row execute function public.race_cap();
`;

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike(`alter role runout_server login; ${WATCH}`));
});

after(() => cluster?.stop());

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });
const phoneOf = (i: number) => `416-555-${String(1000 + i).padStart(4, "0")}`;

type Answer<T = unknown> = { status: number; body: { data?: T; error?: { code: string; message: string } } };

/** A fresh database, `count` callers each with their own server connection, and an admin connection. */
function arena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `signup_admin_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const legacy = postgres({ host: dir, port, user: "postgres", database, max: count, onnotice: () => {} });
  const stores = Array.from({ length: count }, () => postgresStore({ host: dir, port, user: "runout_server", database }));
  const call = async <T>(caller: number, method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Answer<T>> => {
    const response = await handle(
      new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
      { store: stores[caller], limits: { secret: LIMITS_SECRET } },
    );
    return { status: response.status, body: (await response.json()) as Answer<T>["body"] };
  };
  /** A player signs up through the route, from their own address. */
  const join = (caller: number, id: string, p: SignupInput) =>
    call<{ status: string }>(caller, "POST", `/api/v1/events/${id}/signups`, p, { "x-real-ip": `192.0.2.${caller + 1}` });
  /** The director, with the key, from the venue's address. */
  const director = () => ({ authorization: `Bearer ${KEY}`, "x-real-ip": "198.51.100.7" });
  const setStatus = (caller: number, id: string, registrationId: string, status: string) =>
    call<null>(caller, "PATCH", `/api/v1/events/${id}/signups/${registrationId}`, { status }, director());
  const setSettings = (caller: number, id: string, open: boolean, cap: number | null) =>
    call<SignupSummary>(caller, "PUT", `/api/v1/events/${id}/signup-settings`, { open, cap }, director());
  /** Runs `fn` as the public role, the way the web app reaches the old functions. */
  const asAnon = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    legacy.begin(async (tx) => {
      await tx`set local role anon`;
      return fn(tx);
    }) as Promise<T>;
  const event = async (id: string, cap: number | null) =>
    asAnon(async (tx) => {
      const state = { id, name: "Race night", status: "setup", updatedAt: 1 };
      await tx`select public.save_tournament(${id}, ${KEY}, ${tx.json(state)}, ${tx.json(state)}, 0)`;
      await tx`select public.set_signup(${id}, ${KEY}, true, ${cap})`;
    });
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} callers never all waited on the event's lock`);
  };
  const hold = async (id: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from public.signup_settings where event_id = ${id} for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  const line = async (id: string) =>
    admin<{ id: string; phone: string; status: string }[]>`
      select id, phone, status from public.registrations where event_id = ${id} and source = 'signup' order by created_at, id`;
  /** The most that were ever confirmed at once on the event, after any statement. */
  const mostConfirmed = async (id: string) =>
    (await admin<{ most: number }[]>`select coalesce(max(confirmed), 0)::int as most from public.race_confirmed where event_id = ${id}`)[0].most;
  const promoted = async (id: string) =>
    admin<{ registration_id: string; n: number }[]>`
      select registration_id, count(*)::int as n from public.race_promoted where event_id = ${id} group by registration_id`;
  const caps = async (id: string) => (await admin<{ cap: number | null }[]>`select cap from public.race_caps where event_id = ${id} order by seq`).map((r) => r.cap);
  const close = async () => {
    await admin.end();
    await legacy.end();
  };
  return { admin, join, setStatus, setSettings, asAnon, event, blocked, hold, line, mostConfirmed, promoted, caps, close };
}

test("race: the director removes 6 players (3 through the route, 3 the old way) while 30 sign-ups arrive: never more than the cap confirmed, nobody promoted twice", { skip }, async () => {
  const { join, setStatus, asAnon, event, blocked, hold, line, mostConfirmed, promoted, close } = arena(36);
  const id = "admin001";
  await event(id, 10);
  // 15 already in: 10 confirmed, 5 waiting.
  for (let i = 0; i < 15; i++) assert.equal((await join(i, id, player(`Early ${i}`, phoneOf(i)))).status, 200);
  const before = await line(id);
  assert.deepEqual(before.map((r) => r.status), [...Array(10).fill("confirmed"), ...Array(5).fill("waitlisted")]);
  // The director removes six of those confirmed, from the middle of the line.
  const leaving = [1, 2, 4, 5, 7, 8].map((i) => before[i].id);

  const release = await hold(id);
  const signups = Array.from({ length: 30 }, (_, i) => join(i, id, player(`Late ${i}`, phoneOf(100 + i))));
  const viaRoute = leaving.slice(0, 3).map((r, i) => setStatus(30 + i, id, r, "withdrawn"));
  const viaOld = leaving.slice(3).map((r) =>
    asAnon((tx) => tx`select public.set_registration_status(${id}, ${KEY}, ${r}::uuid, 'withdrawn')`),
  );
  await blocked(36);
  await release();
  const joined = await Promise.all(signups);
  const removed = await Promise.all(viaRoute);
  await Promise.all(viaOld);

  assert.deepEqual(joined.map((a) => a.status), Array(30).fill(200), JSON.stringify(joined.find((a) => a.status !== 200)?.body));
  assert.deepEqual(removed.map((a) => a.status), [200, 200, 200], JSON.stringify(removed.find((a) => a.status !== 200)?.body));
  assert.ok((await mostConfirmed(id)) <= 10, "never more than the cap confirmed, after any statement");

  const rows = await line(id);
  assert.equal(rows.length, 45);
  assert.deepEqual(rows.filter((r) => leaving.includes(r.id)).map((r) => r.status), Array(6).fill("withdrawn"));
  const stillIn = rows.filter((r) => r.status !== "withdrawn");
  assert.deepEqual(
    stillIn.map((r) => r.status),
    stillIn.map((_, i) => (i < 10 ? "confirmed" : "waitlisted")),
    "the cap is full and the spots go in line order: nobody waits while a spot is free",
  );
  const moves = await promoted(id);
  assert.ok(moves.every((m) => m.n === 1), "nobody was promoted twice");
  // Every promotion took someone off the waiting list into a spot that is still theirs.
  const confirmedIds = new Set(stillIn.filter((r) => r.status === "confirmed").map((r) => r.id));
  for (const m of moves) assert.ok(confirmedIds.has(m.registration_id));
  // Each sign-up was told what its row says now, or was told waitlisted and promoted since.
  const promotedIds = new Set(moves.map((m) => m.registration_id));
  for (const [i, answer] of joined.entries()) {
    const row = rows.find((r) => r.phone === phoneOf(100 + i));
    assert.ok(row);
    if (answer.body.data?.status !== row.status) assert.ok(answer.body.data?.status === "waitlisted" && promotedIds.has(row.id));
  }
  await close();
});

test("race: eight cap changes at once: the last write wins, each answer matches its moment, and nobody is moved back", { skip }, async () => {
  const { admin, join, setSettings, event, blocked, hold, line, mostConfirmed, promoted, caps, close } = arena(20);
  const id = "admin002";
  await event(id, 5);
  for (let i = 0; i < 20; i++) assert.equal((await join(i, id, player(`P ${i}`, phoneOf(i)))).status, 200);
  const written = (await caps(id)).length;

  const asked = [3, 6, 9, 12, 4, 7, 10, 13];
  const release = await hold(id);
  const changes = asked.map((cap, i) => setSettings(i, id, true, cap));
  await blocked(asked.length);
  await release();
  const answers = await Promise.all(changes);
  assert.deepEqual(answers.map((a) => a.status), Array(asked.length).fill(200), JSON.stringify(answers.find((a) => a.status !== 200)?.body));

  // The order the changes were written in, from the settings row's own log.
  const order = (await caps(id)).slice(written);
  assert.deepEqual([...order].sort((a, b) => (a ?? 0) - (b ?? 0)), [...asked].sort((a, b) => a - b), "each change wrote once");
  const rows = await line(id);
  const [{ cap: kept }] = await admin<{ cap: number | null }[]>`select cap from public.signup_settings where event_id = ${id}`;
  assert.equal(kept, order.at(-1), "the last write wins");

  // Walk the changes in the order they were written: raising lets the oldest in, lowering moves nobody back.
  let confirmed = 5;
  for (const cap of order) {
    confirmed = Math.max(confirmed, Math.min(cap ?? 20, 20));
    const answer = answers[asked.indexOf(cap as number)].body.data as SignupSummary;
    assert.equal(answer.cap, cap, "each answer shows the cap it set");
    assert.equal(answer.confirmed.length, confirmed, `the answer for cap ${cap} counts what was confirmed at that moment`);
    assert.equal(answer.waitlisted, 20 - confirmed);
  }
  assert.equal(confirmed, 13);
  assert.deepEqual(rows.map((r) => r.status), [...Array(13).fill("confirmed"), ...Array(7).fill("waitlisted")], "the oldest hold the spots");
  assert.equal(await mostConfirmed(id), 13);
  assert.ok((await promoted(id)).every((m) => m.n === 1), "nobody was promoted twice");
  await close();
});

test("race: removals at once on two events each fill only their own event's spots", { skip }, async () => {
  const { join, setStatus, event, line, close } = arena(24);
  await event("admin003", 4);
  await event("admin004", 4);
  for (let i = 0; i < 8; i++) {
    assert.equal((await join(i, "admin003", player(`A ${i}`, phoneOf(i)))).status, 200);
    assert.equal((await join(8 + i, "admin004", player(`B ${i}`, phoneOf(i)))).status, 200);
  }
  const a = await line("admin003");
  const b = await line("admin004");
  // Each event: remove its 4 confirmed at once; its own 4 waiting move up, nobody from the other event.
  const answers = await Promise.all([
    ...a.slice(0, 4).map((r, i) => setStatus(i, "admin003", r.id, "withdrawn")),
    ...b.slice(0, 4).map((r, i) => setStatus(4 + i, "admin004", r.id, "withdrawn")),
  ]);
  assert.deepEqual(answers.map((x) => x.status), Array(8).fill(200));
  for (const id of ["admin003", "admin004"]) {
    assert.deepEqual((await line(id)).map((r) => r.status), [...Array(4).fill("withdrawn"), ...Array(4).fill("confirmed")]);
  }
  await close();
});
