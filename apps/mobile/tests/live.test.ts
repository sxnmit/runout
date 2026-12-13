import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, cancelTournament, createTournament, endEarly, reportWinner, start, toPublic, currentMatches, type Tournament } from "@runout/domain/engine";
import { eventIdFrom, liveView, staleNotice } from "../lib/standings.ts";
import { fetchPublicEvent } from "../lib/public-event.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(names: string[], lives: number): Tournament {
  const rng = rngFrom(7);
  let t = createTournament({ name: "Thursday Lives", tables: 2 }, rng);
  for (const name of names) t = addPlayer(t, { name, lives }, rng);
  return t;
}

/** Plays every open match, the first-listed player winning, until someone has won. */
function playOut(t: Tournament): Tournament {
  const rng = rngFrom(3);
  while (t.status !== "done") {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m);
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

test("sign-up shows everyone signed up, with no places yet", () => {
  const view = liveView(toPublic(field(["Ann", "Bo", "Cy"], 2)));
  assert.ok(view?.kind === "lives");
  assert.equal(view.title, "Sign-up");
  assert.equal(view.entrants, 3);
  assert.deepEqual(view.rows.map((r) => r.note), [null, null, null]);
});

test("a finished event shows the winner first, then the runner-up as 2nd", () => {
  const done = toPublic(playOut(start(field(["Ann", "Bo", "Cy", "Di"], 1), rngFrom(1))));
  const view = liveView(done);
  assert.ok(view?.kind === "lives");
  assert.equal(view.title, "Final");
  assert.equal(view.left, 1);
  assert.deepEqual(view.rows.map((r) => r.note), ["Winner", "2nd", "Out", "Out"]);
  assert.ok(view.rows[0].lives > 0);
});

test("a director's full copy is shown stripped, never with private fields", () => {
  const full = start(field(["Ann", "Bo"], 2), rngFrom(1));
  const view = liveView(full);
  assert.ok(view?.kind === "lives");
  assert.ok(!JSON.stringify(view).includes(full.seed));
  for (const row of view.rows) assert.deepEqual(Object.keys(row).sort(), ["id", "lives", "name", "note"], "a row carries only what the screen shows");
});

test("team events and unreadable rows are told apart from tournaments", () => {
  assert.deepEqual(liveView({ kind: "team", name: "Doubles", updatedAt: 5 }), { kind: "team", name: "Doubles", updatedAt: 5 });
  assert.equal(liveView(null), null);
  assert.equal(liveView({ name: "no players" }), null);
});

test("standings that stop updating say so after two failed pulls", () => {
  const lastGood = 1_000_000;
  assert.equal(staleNotice({ lastGood, failures: 0, checkedAt: lastGood }), null);
  assert.equal(staleNotice({ lastGood, failures: 1, checkedAt: lastGood + 8_000 }), null, "one dropped request is not worth a warning");
  assert.equal(staleNotice({ lastGood, failures: 2, checkedAt: lastGood + 12_400 }), "Reconnecting, last updated 12s ago");
  assert.equal(staleNotice({ lastGood, failures: 30, checkedAt: lastGood + 150_000 }), "Reconnecting, last updated 2m ago");
  assert.equal(staleNotice({ lastGood: null, failures: 5, checkedAt: lastGood }), null, "before the first copy the screen has its own message");
});

test("a pasted live link opens the same event as its id", () => {
  assert.equal(eventIdFrom("  abc123 "), "abc123");
  assert.equal(eventIdFrom("https://runout.example/live/abc123"), "abc123");
  assert.equal(eventIdFrom("https://runout.example/live/abc123/board?x=1"), "abc123");
});

test("the app asks only for the public copy of one event, with the publishable key", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const reply = (body: unknown, ok = true) =>
    (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: init?.headers as Record<string, string> });
      return { ok, json: async () => body } as Response;
    }) as typeof fetch;
  const config = { url: "https://staging.example", key: "pk" };

  assert.deepEqual(await fetchPublicEvent("a b", config, { request: reply([{ state: { id: "x" } }]) }), { status: "found", state: { id: "x" } });
  assert.equal(calls[0].url, "https://staging.example/rest/v1/tournaments?select=state&id=eq.a%20b");
  assert.equal(calls[0].headers.apikey, "pk");
  assert.deepEqual(await fetchPublicEvent("x", config, { request: reply([]) }), { status: "missing" });
  assert.deepEqual(await fetchPublicEvent("x", config, { request: reply({}, false) }), { status: "error" });
  const broken = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.deepEqual(await fetchPublicEvent("x", config, { request: broken }), { status: "error" });
});

test("closing the screen cancels the request it was waiting on", async () => {
  let seen: AbortSignal | undefined;
  const hang = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      seen = init?.signal ?? undefined;
      seen?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as typeof fetch;
  const closing = new AbortController();
  const pending = fetchPublicEvent("x", { url: "https://staging.example", key: "pk" }, { request: hang, signal: closing.signal });
  closing.abort();
  assert.deepEqual(await pending, { status: "error" });
  assert.equal(seen?.aborted, true);
});

test("a tournament stopped early shows who split, and a cancelled one says so", () => {
  const running = start(field(["Ann", "Bo", "Cy", "Di"], 2), rngFrom(5));
  const ended = liveView(toPublic(endEarly(running, "Bar closing")));
  assert.ok(ended?.kind === "lives");
  assert.equal(ended.title, "Ended early");
  // Nobody has lost a life yet, so all four split and nobody is "2nd".
  assert.deepEqual(ended.rows.map((r) => r.note), ["Split", "Split", "Split", "Split"]);
  assert.equal(ended.notice, "Play stopped early. Everyone still in splits the prize. Bar closing");

  const cancelled = liveView(toPublic(cancelTournament(field(["Ann", "Bo"], 2), "Venue flooded")));
  assert.ok(cancelled?.kind === "lives");
  assert.equal(cancelled.title, "Cancelled");
  assert.equal(cancelled.notice, "This event was cancelled. Venue flooded");

  const plain = liveView(toPublic(field(["Ann", "Bo"], 2)));
  assert.equal(plain?.kind === "lives" && plain.notice, null);
});

test("an event the host deleted is told apart from one not published yet", async () => {
  const config = { url: "https://staging.example", key: "pk" };
  const calls: { url: string; body?: string }[] = [];
  const answers = (deleted: unknown, ok = true) =>
    (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined });
      const body = url.includes("/rpc/") ? deleted : [];
      return { ok: url.includes("/rpc/") ? ok : true, json: async () => body } as Response;
    }) as typeof fetch;

  assert.deepEqual(await fetchPublicEvent("abc123", config, { request: answers(true) }), { status: "deleted" });
  assert.equal(calls[1].url, "https://staging.example/rest/v1/rpc/event_deleted");
  assert.deepEqual(JSON.parse(calls[1].body ?? ""), { p_id: "abc123" });
  assert.deepEqual(await fetchPublicEvent("abc123", config, { request: answers(false) }), { status: "missing" });
  // A database without the delete script answers "no such function": still just not published.
  assert.deepEqual(await fetchPublicEvent("abc123", config, { request: answers({ code: "PGRST202" }, false) }), { status: "missing" });
});
