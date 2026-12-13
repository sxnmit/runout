import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, reportWinner, start, toPublic, currentMatches, type Tournament } from "@runout/domain/engine";
import { eventIdFrom, liveView, newer } from "../lib/standings.ts";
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
  assert.ok(!JSON.stringify(view).includes("paid"));
});

test("team events and unreadable rows are told apart from tournaments", () => {
  assert.deepEqual(liveView({ kind: "team", name: "Doubles", updatedAt: 5 }), { kind: "team", name: "Doubles", updatedAt: 5 });
  assert.equal(liveView(null), null);
  assert.equal(liveView({ name: "no players" }), null);
});

test("an older reply never replaces a newer one on screen", () => {
  const t = toPublic(field(["Ann", "Bo"], 2));
  const later = liveView({ ...t, updatedAt: t.updatedAt + 10 });
  const earlier = liveView(t);
  assert.ok(later && earlier);
  assert.equal(newer(later, earlier), later);
  assert.equal(newer(earlier, later), later);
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

  assert.deepEqual(await fetchPublicEvent("a b", config, reply([{ state: { id: "x" } }])), { status: "found", state: { id: "x" } });
  assert.equal(calls[0].url, "https://staging.example/rest/v1/tournaments?select=state&id=eq.a%20b");
  assert.equal(calls[0].headers.apikey, "pk");
  assert.deepEqual(await fetchPublicEvent("x", config, reply([])), { status: "missing" });
  assert.deepEqual(await fetchPublicEvent("x", config, reply({}, false)), { status: "error" });
  const broken = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.deepEqual(await fetchPublicEvent("x", config, broken), { status: "error" });
});
