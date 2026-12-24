// Real races for the public sign-up route (logic migration slice 3B), on a
// real Postgres 16 with one connection per caller, connected as runout_server
// the way the deployed server is. PGlite is a single connection, so it cannot
// race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. To make each race certain rather
// than likely, a holder connection locks the event's sign-up settings row
// first, every sign-up is seen waiting on that lock, and then the holder lets
// go. Postgres does not promise which waiter goes first, so these assert only
// what the design guarantees: the counts, one row per phone, and that the line
// order (created_at) matches who got a spot.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { migrationScript, SUPABASE_SETUP } from "@runout/db/local";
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
  // Databases this branch's scripts have not reached yet (staging before they
  // run): without 0011 and 0018, and with 0011 but not 0018.
  cluster.createDatabase("before_codes");
  // Roles belong to the whole server, so these use SUPABASE_SETUP, which makes them only if missing.
  cluster.psqlFile("before_codes", `${SUPABASE_SETUP}\n${migrationScript(["0011", "0018"])}`);
  cluster.createDatabase("before_route_codes");
  cluster.psqlFile("before_route_codes", `${SUPABASE_SETUP}\n${migrationScript(["0018"])}`);
});

after(() => cluster?.stop());

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });
const phoneOf = (i: number) => `416-555-${String(1000 + i).padStart(4, "0")}`;

type Answer = { status: number; body: { data?: { status: string; code?: string; privateLinks?: boolean }; error?: { code: string; message: string } } };

/** A fresh database, `count` callers each with their own server connection, and an admin connection. */
function arena(count: number, template = "base") {
  const { dir, port } = cluster as Cluster;
  const database = `signup_race_${++databases}`;
  cluster?.createDatabase(database, template);
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  // The old path's callers, as the public role, each on its own connection.
  const legacy = postgres({ host: dir, port, user: "postgres", database, max: count, onnotice: () => {} });
  const stores = Array.from({ length: count }, () => postgresStore({ host: dir, port, user: "runout_server", database }));
  /** Caller `caller` signs up over its own connection, from its own address unless `from` names another's. */
  const join = async (caller: number, id: string, p: SignupInput, from = caller): Promise<Answer> => {
    const response = await handle(
      new Request(`http://localhost/api/v1/events/${id}/signups`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `192.0.2.${from + 1}` },
        body: JSON.stringify(p),
      }),
      { store: stores[caller], limits: { secret: LIMITS_SECRET } },
    );
    return { status: response.status, body: (await response.json()) as Answer["body"] };
  };
  /** Runs `fn` as the public role, the way the web app reaches the old functions. */
  const asAnon = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    legacy.begin(async (tx) => {
      await tx`set local role anon`;
      return fn(tx);
    }) as Promise<T>;
  /** An event saved by its director with sign-ups open, the old way. */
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
    assert.fail(`${waiting} sign-ups never all waited on the event's lock`);
  };
  /** Holds the event's sign-up settings row lock until the returned function is called. */
  const hold = async (id: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from public.signup_settings where event_id = ${id} for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  /** The event's sign-ups in line order (created_at, id), as the director's list shows them. */
  const line = async (id: string) =>
    admin<{ phone: string; status: string }[]>`
      select phone, status from public.registrations where event_id = ${id} and source = 'signup' order by created_at, id`;
  const close = async () => {
    await admin.end();
    await legacy.end();
  };
  /** The director's list through the route, over caller 0's connection. */
  const list = async (id: string): Promise<{ status: number; body: { data?: { registrations: { name: string; status: string; cancelledAt: number | null }[] } } }> => {
    const response = await handle(
      new Request(`http://localhost/api/v1/events/${id}/signups`, { headers: { authorization: `Bearer ${KEY}`, "x-real-ip": "192.0.2.250" } }),
      { store: stores[0], limits: { secret: LIMITS_SECRET } },
    );
    return { status: response.status, body: (await response.json()) as never };
  };
  return { admin, join, list, asAnon, event, blocked, hold, line, close };
}

test("race: 50 different phones at once for 16 spots: exactly 16 confirmed and 34 waitlisted, and the line order matches", { skip }, async () => {
  const { admin, join, event, blocked, hold, line, close } = arena(50);
  await event("race0001", 16);
  const release = await hold("race0001");
  const all = Array.from({ length: 50 }, (_, i) => join(i, "race0001", player(`Player ${i}`, phoneOf(i))));
  await blocked(50);
  await release();
  const answers = await Promise.all(all);
  assert.deepEqual(answers.map((a) => a.status), Array(50).fill(200), JSON.stringify(answers.find((a) => a.status !== 200)?.body));
  const told = answers.map((a) => a.body.data?.status);
  assert.equal(told.filter((s) => s === "confirmed").length, 16);
  assert.equal(told.filter((s) => s === "waitlisted").length, 34);
  const rows = await line("race0001");
  assert.equal(rows.length, 50);
  assert.deepEqual(rows.map((r) => r.status), [...Array(16).fill("confirmed"), ...Array(34).fill("waitlisted")], "the first 16 in line hold the spots");
  // Each caller was told what the row says.
  for (const [i, answer] of answers.entries()) assert.equal(answer.body.data?.status, rows.find((r) => r.phone === phoneOf(i))?.status);
  // Each got its own private code (0018), and only its hash is kept, one per sign-up.
  const codes = answers.map((a) => a.body.data?.code ?? "");
  for (const code of codes) assert.match(code, /^[0-9a-f]{32}$/);
  assert.equal(new Set(codes).size, 50);
  const [{ kept }] = await admin<{ kept: number }[]>`
    select count(*)::int as kept from public.signup_codes c join public.registrations r on r.id = c.registration_id where r.event_id = 'race0001'`;
  assert.equal(kept, 50);
  await close();
});

test("race: the same phone 50 times at once is one row; one is told confirmed and 49 'listed'", { skip }, async () => {
  const { admin, join, event, blocked, hold, line, close } = arena(50);
  await event("race0002", 16);
  const release = await hold("race0002");
  // Typed 50 ways would be nicer, but the phone_key is what matters: vary the spacing.
  const all = Array.from({ length: 50 }, (_, i) => join(i, "race0002", player(`Ann ${i}`, i % 2 ? "(416) 555-0101" : "+1 416 555 0101")));
  await blocked(50);
  await release();
  const answers = await Promise.all(all);
  assert.deepEqual(answers.map((a) => a.status), Array(50).fill(200));
  const told = answers.map((a) => a.body.data?.status);
  assert.equal(told.filter((s) => s === "confirmed").length, 1);
  assert.equal(told.filter((s) => s === "listed").length, 49);
  assert.deepEqual(
    answers.map((a) => (a.body.data?.status === "confirmed") === /^[0-9a-f]{32}$/.test(a.body.data?.code ?? "")),
    Array(50).fill(true),
    "only the one new place on the list gets a code",
  );
  // The 49 "listed" answers only say that sign-ups here get private links (0018 is in).
  assert.ok(answers.filter((a) => a.body.data?.status === "listed").every((a) => a.body.data?.privateLinks === true));
  assert.equal((await line("race0002")).length, 1);
  const [{ count }] = await admin<{ count: number }[]>`select count(*)::int as count from public.players where phone_key = '4165550101'`;
  assert.equal(count, 1);
  await close();
});

test("race: the same new phone on two events at once makes one player and one registration on each", { skip }, async () => {
  const { admin, join, event, close } = arena(20);
  await event("race0003", null);
  await event("race0004", null);
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i, i % 2 ? "race0003" : "race0004", player("Ann", "416-555-0101"))));
  assert.deepEqual(answers.map((a) => a.status), Array(20).fill(200), JSON.stringify(answers.find((a) => a.status !== 200)?.body));
  const [{ players }] = await admin<{ players: number }[]>`select count(*)::int as players from public.players`;
  const rows = await admin<{ event_id: string; n: number }[]>`select event_id, count(*)::int as n from public.registrations group by event_id order by event_id`;
  assert.equal(players, 1, "a second insert of the phone finds the first, never fails");
  assert.deepEqual([...rows], [{ event_id: "race0003", n: 1 }, { event_id: "race0004", n: 1 }]);
  await close();
});

test("race: sign-ups racing the director closing sign-ups: each is either in before the close or refused, never half", { skip }, async () => {
  const { admin, join, asAnon, event, blocked, hold, line, close } = arena(30);
  await event("race0005", 10);
  const release = await hold("race0005");
  const before = Array.from({ length: 15 }, (_, i) => join(i, "race0005", player(`Early ${i}`, phoneOf(i))));
  await blocked(15);
  const closing = asAnon((tx) => tx`select public.set_signup('race0005', ${KEY}, false, 10)`);
  await blocked(16);
  const after = Array.from({ length: 15 }, (_, i) => join(15 + i, "race0005", player(`Late ${i}`, phoneOf(15 + i))));
  await blocked(31);
  await release();
  const answers = await Promise.all([...before, ...after]);
  await closing;
  const signedUp = answers.filter((a) => a.status === 200);
  const refused = answers.filter((a) => a.status !== 200);
  for (const a of refused) assert.deepEqual([a.status, a.body.error?.code, a.body.error?.message], [422, "refused", "Sign-ups are closed."]);
  const rows = await line("race0005");
  assert.equal(rows.length, signedUp.length, "a row for every sign-up that was told it was in, and none for one that was refused");
  assert.deepEqual(
    rows.map((r) => r.status),
    rows.map((_, i) => (i < 10 ? "confirmed" : "waitlisted")),
    "the spots still go in line order",
  );
  const [{ open }] = await admin<{ open: boolean }[]>`select open from public.signup_settings where event_id = 'race0005'`;
  assert.equal(open, false);
  // Once closed, nobody gets in.
  const late = await join(0, "race0005", player("Too late", phoneOf(99)));
  assert.equal(late.status, 422);
  await close();
});

test("race: the old register_player and the route at once on one event share the 16 spots exactly", { skip }, async () => {
  const { asAnon, join, event, blocked, hold, line, close } = arena(25);
  await event("race0006", 16);
  const release = await hold("race0006");
  const viaRoute = Array.from({ length: 25 }, (_, i) => join(i, "race0006", player(`Route ${i}`, phoneOf(i))).then((a) => a.body.data?.status));
  const viaOld = Array.from({ length: 25 }, (_, i) =>
    asAnon(async (tx) => {
      const [{ r }] = await tx<{ r: { status: string } }[]>`
        select public.register_player(${"race0006"}, ${`Old ${i}`}, ${phoneOf(25 + i)}, null, null, null, null) as r`;
      return r.status;
    }),
  );
  await blocked(50);
  await release();
  const told = await Promise.all([...viaRoute, ...viaOld]);
  assert.equal(told.filter((s) => s === "confirmed").length, 16);
  assert.equal(told.filter((s) => s === "waitlisted").length, 34);
  // Counts only: register_player stamps created_at with its transaction's start
  // (now()), not the moment it got the lock, so its rows can sit earlier in the
  // line than the order the spots were given. The route stamps clock_timestamp().
  const rows = await line("race0006");
  assert.equal(rows.length, 50);
  assert.equal(rows.filter((r) => r.status === "confirmed").length, 16);
  await close();
});

test("race: 20 sign-ups at once from one caller to one event: exactly 5 are judged, 15 are refused 429, and another caller is unaffected", { skip }, async () => {
  const { admin, join, event, line, close } = arena(21);
  await event("race0007", null);
  // One venue wifi, many phones: 20 connections, one address.
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i, "race0007", player(`Wifi ${i}`, phoneOf(i)), 0)));
  const statuses = answers.map((a) => a.status).sort();
  assert.deepEqual(statuses, [...Array(5).fill(200), ...Array(15).fill(429)]);
  for (const a of answers.filter((x) => x.status === 429)) assert.equal(a.body.error?.code, "rate-limited");
  assert.equal((await line("race0007")).length, 5, "nobody refused by the limit was signed up");
  const counts = await admin<{ count: number }[]>`select count from public.api_limits where bucket like 'signup:race0007:%'`;
  assert.deepEqual(counts.map((r) => r.count), [5], "the refused tries were not counted");
  assert.equal((await join(20, "race0007", player("Other caller", phoneOf(20)))).status, 200);
  await close();
});

for (const [template, scripts] of [["before_codes", "0011 and 0018"], ["before_route_codes", "0018"]] as const) {
  test(`before ${scripts} run: 12 sign-ups at once through the route all go in with no code, and the director's list loads`, { skip }, async () => {
    // postgres.js fails a whole transaction once any statement in it failed,
    // even one rolled back to a savepoint, so the route must not call a
    // function the database lacks (staging on Dec 17 answered 500 here).
    const { join, list, event, blocked, hold, line, close } = arena(12, template);
    await event("race0009", 8);
    const release = await hold("race0009");
    const answers = Array.from({ length: 12 }, (_, i) => join(i, "race0009", player(`Early ${i}`, phoneOf(i))));
    await blocked(12);
    await release();
    const told = await Promise.all(answers);
    for (const a of told) assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(told.map((a) => a.body.data?.code), Array(12).fill(undefined), "no private code before the scripts");
    assert.equal(told.filter((a) => a.body.data?.status === "confirmed").length, 8);
    assert.equal((await line("race0009")).length, 12);
    // The same phone again is "listed" with no word of private links: the route gives none here.
    const again = await join(0, "race0009", player("Early 0 again", phoneOf(0)));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(again.body.data, { status: "listed" });
    const shown = await list("race0009");
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.equal(shown.body.data?.registrations.length, 12);
    assert.ok(shown.body.data?.registrations.every((r) => r.cancelledAt === null));
    await close();
  });
}
