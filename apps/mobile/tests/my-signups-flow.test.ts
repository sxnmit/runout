// The My sign-ups journey end to end against a stand-in for the Runout database's REST
// address: my_signup, cancel_signup (0011_signup_codes.sql), the public copy and event_deleted.
import assert from "node:assert/strict";
import test from "node:test";
import { createMySignupsFlow } from "../lib/my-signups-flow.ts";
import { cancelMine, readMine } from "../lib/my-signups-remote.ts";
import { createSeenStore } from "../lib/my-signups-seen.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";

const CONFIG = { url: "https://db.example", key: "publishable" };
const E1 = "evfriday01";
const E2 = "evsunday02";
const E3 = "evlastwk03";
const C1 = "0123456789abcdef0123456789abcdef";
const C2 = "fedcba9876543210fedcba9876543210";
const C3 = "00000000000000000000000000000003";
const OTHER = "99999999999999999999999999999999";

function fakeStore(): KeyStore {
  const map = new Map<string, string>();
  return {
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/);
      assert.ok(Buffer.byteLength(v) <= 2048);
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
}

type Reg = { code: string; name: string; status: "confirmed" | "waitlisted" | "withdrawn"; withdrawnBy: "player" | "director" | null };

/** The database as the phone sees it. `calls` counts requests per event id. */
function fakeServer() {
  const events = new Map<string, { name: string; date: string; status: string; cancelled?: unknown }>();
  const regs = new Map<string, Reg[]>();
  const deleted = new Set<string>();
  const calls: { fn: string; eventId: string; body: Record<string, unknown> | null }[] = [];
  let down = false;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const mine = (r: Reg) => ({ name: r.name, status: r.status, withdrawnBy: r.withdrawnBy });

  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (down) throw new TypeError("Network request failed");
    const url = new URL(String(input));
    assert.equal(url.origin, CONFIG.url);
    assert.equal((init?.headers as Record<string, string>).apikey, CONFIG.key);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (url.pathname === "/rest/v1/tournaments") {
      const id = (url.searchParams.get("id") ?? "").replace(/^eq\./, "");
      calls.push({ fn: "public", eventId: id, body });
      const e = events.get(id);
      return json(200, e ? [{ state: e }] : []);
    }
    const fn = url.pathname.replace("/rest/v1/rpc/", "");
    const eventId = String(body?.p_event_id ?? body?.p_id ?? "");
    calls.push({ fn, eventId, body });
    if (fn === "event_deleted") return json(200, deleted.has(String(body?.p_id)));
    const reg = (regs.get(eventId) ?? []).find((r) => r.code === body?.p_code);
    if (fn === "my_signup") return json(200, reg ? mine(reg) : null);
    if (fn === "cancel_signup") {
      if (!reg) return json(400, { code: "P0001", message: "this sign-up link does not work. Ask the host" });
      if (events.get(eventId)?.status !== "setup") return json(400, { code: "P0001", message: "the tournament has started. Ask the host" });
      if (reg.status !== "withdrawn") {
        reg.status = "withdrawn";
        reg.withdrawnBy = "player";
        // The next person waiting moves up.
        const next = (regs.get(eventId) ?? []).find((r) => r.status === "waitlisted");
        if (next) next.status = "confirmed";
      }
      return json(200, mine(reg));
    }
    return json(404, { code: "PGRST202", message: "no such function" });
  }) as typeof fetch;

  return {
    events,
    regs,
    deleted,
    calls,
    request,
    setDown: (d: boolean) => {
      down = d;
    },
  };
}

async function setup() {
  const server = fakeServer();
  const store = fakeStore();
  const codes = createSignupCodes(store);
  const seen = createSeenStore(store);
  let clock = new Date("2026-12-22T21:00:00Z");
  const flow = createMySignupsFlow({ codes, seen, config: CONFIG, request: server.request, now: () => clock });
  return {
    server,
    codes,
    seen,
    flow,
    tick: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

test("acceptance 1: every saved code is one row with event name, date and status", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday 9-Ball", date: "2026-12-27", status: "setup" });
  server.events.set(E2, { name: "Sunday 8-Ball", date: "2026-12-28", status: "running" });
  server.events.set(E3, { name: "Last week", date: "2026-12-15", status: "done" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  server.regs.set(E2, [{ code: C2, name: "Ann", status: "waitlisted", withdrawnBy: null }]);
  server.regs.set(E3, [{ code: C3, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await codes.put({ eventId: E2, code: C2, name: "Ann" });
  await codes.put({ eventId: E3, code: C3, name: "Ann" });

  const failed = await flow.checkAll(await flow.load());
  assert.equal(failed.size, 0);
  const rows = await flow.load();
  const by = Object.fromEntries(rows.map((r) => [r.eventId, r.seen]));
  assert.deepEqual([by[E1]?.eventName, by[E1]?.date, by[E1]?.status], ["Friday 9-Ball", "2026-12-27", "confirmed"]);
  assert.equal(by[E2]?.status, "no-spot");
  assert.equal(by[E3]?.status, "finished");
});

test("acceptance 2: cancel frees the spot, removes the code from the phone and keeps the row as cancelled", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday 9-Ball", date: "2026-12-27", status: "setup" });
  const waiting: Reg = { code: OTHER, name: "Bo", status: "waitlisted", withdrawnBy: null };
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }, waiting]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());

  const [row] = await flow.load();
  const outcome = await flow.cancel(row);
  assert.equal(outcome.ok, true);
  assert.equal(await codes.get(E1), null, "the code is gone from the phone");
  // The director's list now has Ann withdrawn by the player and Bo moved up.
  assert.deepEqual(server.regs.get(E1)?.[0], { code: C1, name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  assert.equal(waiting.status, "confirmed");
  const after = await flow.load();
  assert.equal(after.length, 1);
  assert.equal(after[0].code, null);
  assert.equal(after[0].seen?.status, "cancelled");
  assert.equal(after[0].seen?.eventName, "Friday 9-Ball");
  // A cancelled row is never asked about again: its code is gone.
  const before = server.calls.length;
  await flow.checkAll(after);
  assert.equal(server.calls.length, before);
  // And it can be cleared.
  await flow.clear(after[0]);
  assert.deepEqual(await flow.load(), []);
});

test("acceptance 3: leaving the waiting list works the same way", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday 9-Ball", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "waitlisted", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());
  const [row] = await flow.load();
  assert.equal(row.seen?.status, "waiting");
  assert.equal((await flow.cancel(row)).ok, true);
  assert.equal(await codes.get(E1), null);
  assert.equal((await flow.load())[0].seen?.status, "cancelled");
});

test("cancel after the event started is refused and the row is read again", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday 9-Ball", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());
  server.events.get(E1)!.status = "running";
  const [row] = await flow.load();
  const outcome = await flow.cancel(row);
  assert.deepEqual(outcome.ok ? null : outcome.kind, "started");
  assert.ok(await codes.get(E1), "the code stays");
  assert.equal((await flow.load())[0].seen?.status, "playing");
});

test("cancel with no answer keeps the code, so trying again is safe", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  const [row] = await flow.load();
  server.setDown(true);
  const outcome = await flow.cancel(row);
  assert.equal(outcome.ok ? null : outcome.kind, "offline");
  assert.ok(await codes.get(E1));
  server.setDown(false);
  assert.equal((await flow.cancel(row)).ok, true);
  // A second cancel (another tap, another phone) answers the same.
  assert.equal((await cancelMine(CONFIG, E1, C1, { request: server.request })).ok, true);
});

test("acceptance 4: an event the director deleted shows This event was removed and can be cleared", async () => {
  const { server, codes, flow } = await setup();
  server.deleted.add(E1);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());
  const [row] = await flow.load();
  assert.equal(row.seen?.status, "gone");
  await flow.clear(row);
  assert.deepEqual(await flow.load(), []);
  assert.equal(await codes.get(E1), null);
});

test("acceptance 5: one check per row when asked, none for finished rows, one at a time per row", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.events.set(E3, { name: "Done", date: "2026-12-15", status: "done" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  server.regs.set(E3, [{ code: C3, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await codes.put({ eventId: E3, code: C3, name: "Ann" });
  const rows = await flow.load();
  // Two asks at once (screen open and a pull) share one check per row.
  await Promise.all([flow.checkAll(rows), flow.checkAll(rows)]);
  const perEvent = (id: string) => server.calls.filter((c) => c.eventId === id && c.fn !== "event_deleted").length;
  // A check is the sign-up read and the public copy read.
  assert.equal(perEvent(E1), 2);
  assert.equal(perEvent(E3), 2);
  // The finished event is not asked about again.
  server.calls.length = 0;
  await flow.checkAll(await flow.load());
  assert.equal(perEvent(E3), 0);
  assert.equal(perEvent(E1), 2);
});

test("acceptance 6: offline keeps the last known status and when it was checked", async () => {
  const { server, codes, flow, tick } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "waitlisted", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());
  const checkedAt = (await flow.load())[0].seen?.checkedAt;
  assert.equal(checkedAt, "2026-12-22T21:00:00.000Z");
  tick(60_000);
  server.setDown(true);
  const failed = await flow.checkAll(await flow.load());
  assert.deepEqual([...failed], [E1]);
  const [row] = await flow.load();
  assert.equal(row.seen?.status, "waiting");
  assert.equal(row.seen?.checkedAt, checkedAt);
});

test("L2: moved up from the waiting list shows You're in on the next check", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  const me: Reg = { code: C1, name: "Ann", status: "waitlisted", withdrawnBy: null };
  server.regs.set(E1, [me]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await flow.checkAll(await flow.load());
  me.status = "confirmed";
  await flow.checkAll(await flow.load());
  assert.equal((await flow.load())[0].seen?.status, "confirmed");
});

test("a check that ends after a cancel never overwrites it (#269)", async () => {
  const server = fakeServer();
  const store = fakeStore();
  const codes = createSignupCodes(store);
  const seen = createSeenStore(store);
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  // Reads answer only once let go; the cancel goes straight through.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await server.request(input, init);
    if (!String(input).endsWith("/cancel_signup")) await gate;
    return res;
  }) as typeof fetch;
  const flow = createMySignupsFlow({ codes, seen, config: CONFIG, request });
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  const [row] = await flow.load();
  const checking = flow.check(row);
  // Let the check's reads reach the server (they saw "confirmed") before the cancel.
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(server.calls.some((c) => c.fn === "my_signup"));
  assert.equal((await flow.cancel(row)).ok, true);
  release();
  await checking;
  assert.equal((await flow.load())[0].seen?.status, "cancelled");
});

test("a host's removal shows as taken off, and a code that matches nothing shows not found", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.events.set(E2, { name: "Sunday", date: "2026-12-28", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "withdrawn", withdrawnBy: "director" }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  await codes.put({ eventId: E2, code: C2, name: "Ann" });
  await flow.checkAll(await flow.load());
  const by = Object.fromEntries((await flow.load()).map((r) => [r.eventId, r.seen?.status]));
  assert.deepEqual(by, { [E1]: "removed", [E2]: "not-found" });
});

test("readMine never sends a code that isn't one, and reads a broken reply as no answer", async () => {
  const server = fakeServer();
  assert.deepEqual(await readMine(CONFIG, E1, "not-a-code", { request: server.request }), { kind: "no-match" });
  assert.deepEqual(await readMine(CONFIG, "nope", C1, { request: server.request }), { kind: "no-match" });
  assert.equal(server.calls.length, 0);
  const odd = (async () => new Response("<html>proxy</html>", { status: 200 })) as typeof fetch;
  assert.deepEqual(await readMine(CONFIG, E1, C1, { request: odd }), { kind: "error" });
  const weird = (async () => new Response(JSON.stringify({ name: 1 }), { status: 200 })) as typeof fetch;
  assert.deepEqual(await readMine(CONFIG, E1, C1, { request: weird }), { kind: "error" });
  const fivehundred = (async () => new Response(JSON.stringify({ message: "boom" }), { status: 500 })) as typeof fetch;
  assert.deepEqual(await readMine(CONFIG, E1, C1, { request: fivehundred }), { kind: "error" });
});

test("the seen store drops broken entries and keeps values small", async () => {
  const store = fakeStore();
  const seen = createSeenStore(store);
  await seen.put({ eventId: E1, eventName: "x".repeat(5000), date: "2026-12-27", playerName: "y".repeat(5000), status: "confirmed", checkedAt: "2026-12-22T21:00:00Z" });
  const [s] = await seen.list();
  assert.equal(s.eventName?.length, 200);
  assert.equal(s.playerName.length, 200);
  await store.setItemAsync(`runout_signup_seen.${E1}`, "{broken");
  assert.deepEqual(await seen.list(), []);
  assert.throws(() => seen.put({ eventId: "bad", eventName: null, date: null, playerName: "a", status: "gone", checkedAt: null }));
});

test("a build without the database address checks nothing", async () => {
  const store = fakeStore();
  const codes = createSignupCodes(store);
  const flow = createMySignupsFlow({ codes, seen: createSeenStore(store), config: null, request: (() => assert.fail("no request")) as typeof fetch });
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  const failed = await flow.checkAll(await flow.load());
  assert.deepEqual([...failed], [E1]);
  assert.equal((await flow.cancel((await flow.load())[0])).ok, false);
});

// Reviewer's repro on PR 332: a check that started before the cancel answers just after the
// seen store saves "cancelled", while the code is still on the phone. It must not write
// "confirmed" back, or the codeless row would drop out of the list instead of showing Cancelled.
test("a check answering right after the cancel's save keeps the row as cancelled", async () => {
  const server = fakeServer();
  const store = fakeStore();
  const codes = createSignupCodes(store);
  const realSeen = createSeenStore(store);
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  // The check's reads saw "confirmed" and answer only once the cancel has saved its entry.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  // The code is gone before "cancelled" is saved, so the #269 guard alone keeps a late check out.
  let codeAtSave: unknown = "not saved";
  const seen: typeof realSeen = {
    ...realSeen,
    async put(entry) {
      if (entry.status === "cancelled") codeAtSave = await codes.get(E1);
      const saved = await realSeen.put(entry);
      if (entry.status === "cancelled") release();
      return saved;
    },
  };
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await server.request(input, init);
    if (!String(input).endsWith("/cancel_signup")) await gate;
    return res;
  }) as typeof fetch;
  const flow = createMySignupsFlow({ codes, seen, config: CONFIG, request });
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  const [row] = await flow.load();
  const checking = flow.check(row);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(server.calls.some((c) => c.fn === "my_signup"));
  assert.equal((await flow.cancel(row)).ok, true);
  await checking;
  const rows = await flow.load();
  assert.equal(rows.length, 1, "the row stays on the list");
  assert.equal(rows[0].seen?.status, "cancelled");
  assert.equal(rows[0].code, null);
  assert.equal(await codes.get(E1), null);
  assert.equal(codeAtSave, null, "code removed before the cancelled entry is saved");
});

// The same race one step later: the check read the code while it was still there, but its
// read only comes back after the cancel removed the code and saved "cancelled".
test("a check whose code read straddles the cancel saves nothing", async () => {
  const server = fakeServer();
  const store = fakeStore();
  const realCodes = createSignupCodes(store);
  const seen = createSeenStore(store);
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  let reached: () => void = () => undefined;
  const guardReached = new Promise<void>((r) => (reached = r));
  let holdGet = true;
  const codes: typeof realCodes = {
    ...realCodes,
    async get(eventId) {
      const value = await realCodes.get(eventId);
      if (holdGet) {
        holdGet = false;
        reached();
        await gate;
      }
      return value;
    },
  };
  const realPut = seen.put;
  seen.put = async (entry) => {
    const saved = await realPut(entry);
    if (entry.status === "cancelled") release();
    return saved;
  };
  const flow = createMySignupsFlow({ codes, seen, config: CONFIG, request: server.request });
  await realCodes.put({ eventId: E1, code: C1, name: "Ann" });
  const [row] = await flow.load();
  const checking = flow.check(row);
  await guardReached;
  assert.equal((await flow.cancel(row)).ok, true);
  await checking;
  const rows = await flow.load();
  assert.equal(rows.length, 1, "the row stays on the list");
  assert.equal(rows[0].seen?.status, "cancelled");
});

test("a refused cancel (event started) still reads the row again after a running check", async () => {
  const { server, codes, flow } = await setup();
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "setup" });
  server.regs.set(E1, [{ code: C1, name: "Ann", status: "confirmed", withdrawnBy: null }]);
  await codes.put({ eventId: E1, code: C1, name: "Ann" });
  const [row] = await flow.load();
  const checking = flow.check(row);
  server.events.set(E1, { name: "Friday", date: "2026-12-27", status: "running" });
  const outcome = await flow.cancel(row);
  await checking;
  assert.equal(outcome.ok, false);
  assert.equal(!outcome.ok && outcome.kind, "started");
  const [after] = await flow.load();
  assert.equal(after.seen?.status, "playing");
  assert.ok(after.code, "a refused cancel keeps the code");
});
