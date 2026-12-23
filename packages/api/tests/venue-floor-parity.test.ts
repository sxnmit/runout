// POS1 parity: the new server path gives the same results as the old SQL
// path. Two PGlite databases start from the very same rows (SEED_SQL, fixed
// ids). The same steps run on both: on one through 0006's functions as a
// signed-in user (start_tab, start_session, end_session, move_session and the
// direct rename and close the venue app's role may make), on the other
// through the floor routes. After every step both must have answered alike
// (done, or refused in the same words) and hold the same rows. Written
// test-first by the Team C Tester.
//
// Known, intended differences, and only these:
//   - a busy table: 0006 says "Table N already has a session running. End it
//     before starting a new one." (or "That table already has ..."); the route
//     says TABLE_IN_USE (POS1 acceptance 2).
//   - someone not on the staff: 0006 hides the venue in several ways ("That
//     table was not found.", "You are not on this venue's staff."); the route
//     always answers 404 NO_SUCH_VENUE. Both refuse and write nothing.
// Closing a tab has no route until POS4, so both sides close the old way.

import test from "node:test";
import assert from "node:assert/strict";
import { TABLE_IN_USE, NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import type { FloorTabReply, MoveTableTimeReply, StartTableTimeReply } from "../src/venue-floor-contract.ts";
import {
  end,
  HALL,
  MANAGER,
  move,
  openTab,
  OUTSIDER,
  OWNER,
  pgliteEnv,
  R_CHEAP,
  R_OFF,
  R_STD,
  renameTab,
  STAFF,
  start,
  T1,
  T2,
  T3,
  T4,
  T5,
  T6,
  T_ELSE,
  type FloorEnv,
  type Sent,
} from "./venue-floor-shared.ts";

type Step =
  | { op: "open-tab"; user: string; label: string | null; as: string }
  | { op: "start"; user: string; table: string; rate: string; label: string | null; tab: string | null; as: string }
  | { op: "end"; user: string; ref: string }
  | { op: "move"; user: string; ref: string; table: string; rate: string | null; as: string }
  | { op: "rename"; user: string; ref: string; label: string }
  | { op: "close"; user: string; ref: string };

type Outcome = { ok: true } | { ok: false; message: string };

/** One side: its own ids for the step names, and how it runs a step. */
type Side = { env: FloorEnv; ids: Map<string, string>; run(step: Step): Promise<Outcome> };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e));

function oldSide(env: FloorEnv): Side {
  const ids = new Map<string, string>();
  const id = (ref: string | null) => (ref === null ? null : (ids.get(ref) ?? ref));
  const attempt = async (fn: () => Promise<void>): Promise<Outcome> => {
    try {
      await fn();
      return { ok: true };
    } catch (e) {
      return { ok: false, message: messageOf(e) };
    }
  };
  return {
    env,
    ids,
    run: (step) =>
      attempt(async () => {
        switch (step.op) {
          case "open-tab": {
            const [r] = await env.legacy(step.user, "select venue.start_tab($1::uuid, $2::text)::text as r", [HALL, step.label]);
            ids.set(step.as, String(r.r));
            break;
          }
          case "start": {
            const [r] = await env.legacy(step.user, "select venue.start_session($1::uuid, $2::uuid, $3::text, $4::uuid)::text as r", [step.table, step.rate, step.label, id(step.tab)]);
            ids.set(step.as, String(r.r));
            const [t] = await env.admin("select tab_id::text as t from venue.sessions where id = $1::uuid", [r.r]);
            ids.set(`${step.as}.tab`, String(t.t));
            break;
          }
          case "end":
            await env.legacy(step.user, "select venue.end_session($1::uuid)", [id(step.ref)]);
            break;
          case "move": {
            const [r] = await env.legacy(step.user, "select venue.move_session($1::uuid, $2::uuid, $3::uuid)::text as r", [id(step.ref), step.table, step.rate]);
            ids.set(step.as, String(r.r));
            break;
          }
          case "rename": {
            const rows = await env.legacy(step.user, "update venue.sessions set label = $2::text where id = $1::uuid and table_id is null returning id", [id(step.ref), step.label]);
            if (rows.length === 0) throw new Error("(no row)");
            break;
          }
          case "close":
            await env.legacy(step.user, "update venue.sessions set ended_at = now() where id = $1::uuid", [id(step.ref)]);
            break;
        }
      }),
  };
}

function newSide(env: FloorEnv): Side {
  const ids = new Map<string, string>();
  const id = (ref: string) => ids.get(ref) ?? ref;
  const settle = async <T>(sent: Promise<Sent<T>>, onOk: (data: T) => void): Promise<Outcome> => {
    const s = await sent;
    if (s.status === 200) {
      onOk(s.data);
      return { ok: true };
    }
    assert.ok([400, 403, 404, 409].includes(s.status), `a refusal is a plain answer, not ${s.status} ${JSON.stringify(s.error)}`);
    return { ok: false, message: s.error?.message ?? "" };
  };
  return {
    env,
    ids,
    run: async (step) => {
      switch (step.op) {
        case "open-tab":
          return settle<FloorTabReply>(openTab(env, step.user, step.label), (d) => ids.set(step.as, d.tab.tabId));
        case "start": {
          const body: Record<string, unknown> = { tableId: step.table, rateId: step.rate };
          if (step.label !== null) body.label = step.label;
          if (step.tab !== null) body.tabId = id(step.tab);
          return settle<StartTableTimeReply>(start(env, step.user, body), (d) => {
            ids.set(step.as, d.tableTime.tableTimeId);
            ids.set(`${step.as}.tab`, d.tab.tabId);
          });
        }
        case "end":
          return settle(end(env, step.user, id(step.ref)), () => {});
        case "move": {
          const body: Record<string, unknown> = { tableId: step.table };
          if (step.rate !== null) body.rateId = step.rate;
          return settle<MoveTableTimeReply>(move(env, step.user, id(step.ref), body), (d) => ids.set(step.as, d.started.tableTimeId));
        }
        case "rename":
          return settle(renameTab(env, step.user, id(step.ref), step.label), () => {});
        case "close":
          try {
            await env.legacy(step.user, "update venue.sessions set ended_at = now() where id = $1::uuid", [id(step.ref)]);
            return { ok: true };
          } catch (e) {
            return { ok: false, message: messageOf(e) };
          }
      }
    },
  };
}

/** The rows a side holds, with its own ids swapped for the step names and clocks reduced to open or ended. */
async function state(side: Side) {
  const names = new Map([...side.ids].map(([name, uuid]) => [uuid, name]));
  const rows = await side.env.admin(
    `select id::text, tab_id::text, table_id::text, rate_id::text, hourly_cents, peak_hourly_cents, currency, timezone, peak_days,
            peak_start_hour, peak_end_hour, label, opened_by::text, closed_by::text, ended_at is null as open, source
       from venue.sessions`,
  );
  return rows
    .map((r) => ({ ...r, id: names.get(String(r.id)) ?? `unnamed ${r.label}`, tab_id: r.tab_id === null ? null : (names.get(String(r.tab_id)) ?? "unnamed tab") }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

async function tables(env: FloorEnv) {
  return env.admin("select id::text, number, name, size, status from venue.tables order by number, id");
}

const BUSY = /already has a session running/;

async function compare(step: Step, i: number, oldOut: Outcome, newOut: Outcome, a: Side, b: Side) {
  const what = `step ${i} ${JSON.stringify(step)}`;
  assert.equal(newOut.ok, oldOut.ok, `${what}: old ${JSON.stringify(oldOut)}, new ${JSON.stringify(newOut)}`);
  if (!oldOut.ok && !newOut.ok) {
    if (step.user === OUTSIDER) assert.equal(newOut.message, NO_SUCH_VENUE, what);
    else assert.equal(newOut.message, BUSY.test(oldOut.message) ? TABLE_IN_USE : oldOut.message, what);
  }
  assert.deepEqual(await state(b), await state(a), `${what}: the rows differ`);
}

/** A planned step with "pick:<x>" refs turned into a row the old side has made, or null when it has none of that kind yet. */
function resolve(step: Step, made: { tableTimes: string[]; tabs: string[] }): Step | null {
  const choose = (ref: string, from: string[]) => {
    if (!ref.startsWith("pick:")) return ref;
    if (from.length === 0) return null;
    return from[Math.floor(Number(ref.slice(5)) * from.length)];
  };
  if (step.op === "end" || step.op === "move") {
    const ref = choose(step.ref, made.tableTimes);
    return ref === null ? null : { ...step, ref };
  }
  if (step.op === "rename" || step.op === "close") {
    const ref = choose(step.ref, made.tabs);
    return ref === null ? null : { ...step, ref };
  }
  if (step.op === "start" && step.tab !== null) {
    const tab = choose(step.tab, made.tabs);
    return { ...step, tab };
  }
  return step;
}

async function runBoth(steps: Step[]) {
  const a = oldSide(await pgliteEnv());
  const b = newSide(await pgliteEnv());
  try {
    const made = { tableTimes: [] as string[], tabs: [] as string[] };
    for (const [i, planned] of steps.entries()) {
      // Random steps name "some table time" or "some tab" (pick:<0..1>): one the old side made by now.
      const step = resolve(planned, made);
      if (step === null) continue;
      // A step about a row an earlier refused step never made is skipped on both sides (after checking neither made it).
      const ref = "ref" in step ? step.ref : step.op === "start" ? step.tab : null;
      if (ref !== null && !a.ids.has(ref)) {
        assert.equal(b.ids.has(ref), false, `step ${i}: ${ref} exists on the new side only`);
        continue;
      }
      const oldOut = await a.run(step);
      const newOut = await b.run(step);
      await compare(step, i, oldOut, newOut, a, b);
      if (oldOut.ok && (step.op === "start" || step.op === "move")) made.tableTimes.push(step.as);
      if (oldOut.ok && step.op === "start") made.tabs.push(`${step.as}.tab`);
      if (oldOut.ok && step.op === "open-tab") made.tabs.push(step.as);
    }
    assert.deepEqual(await tables(b.env), await tables(a.env));
    assert.deepEqual(b.env.reports, [], "no server error reported");
  } finally {
    await a.env.close();
    await b.env.close();
  }
}

test("parity, by hand: every rule of 0006 answers the same through the routes as through the old functions", async () => {
  await runBoth([
    { op: "open-tab", user: STAFF, label: "  Walk-up  ", as: "walkup" },
    { op: "open-tab", user: STAFF, label: "   ", as: "blank" },
    { op: "open-tab", user: STAFF, label: "x".repeat(61), as: "long" },
    { op: "start", user: STAFF, table: T1, rate: R_STD, label: "Sam", tab: null, as: "sam" },
    { op: "start", user: MANAGER, table: T1, rate: R_STD, label: "Pat", tab: null, as: "busy" },
    { op: "start", user: STAFF, table: T2, rate: R_STD, label: null, tab: "walkup", as: "onTab" },
    { op: "start", user: STAFF, table: T3, rate: R_STD, label: null, tab: null, as: "inactive" },
    { op: "start", user: STAFF, table: T4, rate: R_STD, label: null, tab: null, as: "maintenance" },
    { op: "start", user: STAFF, table: T5, rate: R_OFF, label: null, tab: null, as: "rateOff" },
    { op: "start", user: STAFF, table: T_ELSE, rate: R_STD, label: null, tab: null, as: "elsewhere" },
    { op: "start", user: STAFF, table: T5, rate: R_STD, label: "x".repeat(61), tab: null, as: "longName" },
    { op: "start", user: OUTSIDER, table: T5, rate: R_STD, label: null, tab: null, as: "outsider" },
    { op: "move", user: STAFF, ref: "sam", table: T2, rate: null, as: "ontoBusy" },
    { op: "move", user: STAFF, ref: "sam", table: T1, rate: null, as: "sameTable" },
    { op: "move", user: STAFF, ref: "sam", table: T5, rate: R_CHEAP, as: "samMoved" },
    { op: "move", user: STAFF, ref: "sam", table: T1, rate: null, as: "endedMove" },
    { op: "end", user: MANAGER, ref: "onTab" },
    { op: "end", user: MANAGER, ref: "onTab" },
    { op: "start", user: STAFF, table: T1, rate: R_STD, label: null, tab: null, as: "tableNamed" },
    { op: "move", user: STAFF, ref: "tableNamed", table: T2, rate: null, as: "tableNamedMoved" },
    { op: "rename", user: STAFF, ref: "walkup", label: " Sam's group " },
    { op: "rename", user: OWNER, ref: "sam.tab", label: "Sam and Lee" },
    { op: "close", user: STAFF, ref: "sam.tab" },
    { op: "start", user: STAFF, table: T1, rate: R_STD, label: null, tab: "sam.tab", as: "closedTab" },
    { op: "rename", user: STAFF, ref: "sam.tab", label: "Too late" },
    { op: "end", user: STAFF, ref: "samMoved" },
    { op: "close", user: MANAGER, ref: "walkup" },
    { op: "move", user: STAFF, ref: "tableNamedMoved", table: T5, rate: null, as: "afterClose" },
  ]);
});

/** A small seeded random number source, so a failing run can be repeated exactly. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomSteps(seed: number, count: number): Step[] {
  const r = random(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const some = () => `pick:${r()}`;
  const users = [STAFF, STAFF, STAFF, MANAGER, OWNER, OUTSIDER];
  const tablesAll = [T1, T2, T5, T6, T1, T2, T5, T6, T3, T4, T_ELSE];
  const rates = [R_STD, R_STD, R_CHEAP, R_OFF];
  const labels = [null, "Sam", "  Pat  ", "Table 1", "Table 2", "\tLee\n", "x".repeat(60)];
  const steps: Step[] = [];
  for (let i = 0; i < count; i++) {
    const user = pick(users);
    const roll = r();
    const as = `s${i}`;
    if (roll < 0.1) steps.push({ op: "open-tab", user, label: pick(["Walk-up", " Bar ", "Lee"]), as });
    else if (roll < 0.4) steps.push({ op: "start", user, table: pick(tablesAll), rate: pick(rates), label: pick(labels), tab: r() < 0.4 ? some() : null, as });
    else if (roll < 0.62) steps.push({ op: "end", user, ref: some() });
    else if (roll < 0.8) steps.push({ op: "move", user, ref: some(), table: pick(tablesAll), rate: r() < 0.5 ? null : pick(rates), as });
    else if (roll < 0.88) steps.push({ op: "rename", user, ref: some(), label: pick(["Renamed", " Sam ", "Table 5"]) });
    else steps.push({ op: "close", user: user === OUTSIDER ? STAFF : user, ref: some() });
  }
  return steps;
}

for (const seed of [1, 2, 3]) {
  test(`parity, at random (seed ${seed}, 120 steps): the same answers and the same rows after every step`, async () => {
    await runBoth(randomSteps(seed, 120));
  });
}
