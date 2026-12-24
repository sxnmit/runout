// Design review 2 fixes (preview/v1-look-r2b): the player payouts tab leads with a dollar amount,
// the standings' rank gutter is filled while play is on, the Events tab and hall finder open on a
// city, and the phone web build hides the desktop scrollbar.
import assert from "node:assert/strict";
import test from "node:test";
import { addPlayer, cancelTournament, createTournament, currentMatches, reportWinner, start, toPublic, type Tournament } from "@runout/domain/engine";
import { showsScrollBar } from "../lib/back.ts";
import { LAST_CITY_KEY, openingCity } from "../components/finder/last-city.ts";
import { DEFAULT_CITY } from "../components/home/model.ts";
import { payouts, standingRows } from "../components/live/model.ts";
import { gutterRanks } from "../components/pool/ranks.ts";
import type { KeyStore } from "../lib/session-store.ts";

function rngFrom(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function field(names: string[], lives: number, entryFee = 20): Tournament {
  const rng = rngFrom(7);
  let t = createTournament({ name: "Thursday Lives", date: "2026-12-17", tables: 2, entryFee }, rng);
  for (const name of names) t = addPlayer(t, { name, lives }, rng);
  return t;
}

function memoryStore(seed: Record<string, string> = {}): KeyStore {
  const kept = new Map(Object.entries(seed));
  return {
    getItemAsync: async (k) => kept.get(k) ?? null,
    setItemAsync: async (k, v) => void kept.set(k, v),
    deleteItemAsync: async (k) => void kept.delete(k),
  };
}

test("payouts: the pot is expected from today's list until play is over, and says so", () => {
  const setup = payouts(toPublic(field(["Ann", "Bo", "Cy"], 2, 20)), null);
  assert.equal(setup.pot, "$60");
  assert.equal(setup.potLabel, "Expected pot");
  assert.match(setup.potBasis, /From 3 sign-ups so far, at \$20 each\. It grows as more sign up\./);

  const running = payouts(toPublic(start(field(["Ann", "Bo", "Cy", "Di"], 1, 25), rngFrom(1))), null);
  assert.equal(running.potLabel, "Expected pot");
  assert.equal(running.potBasis, "4 players at $25 each.");

  assert.equal(payouts(toPublic(field(["Ann"], 1, 0)), null).potBasis, "No entry fee, so there is no prize pot.");
  assert.equal(payouts(toPublic(cancelTournament(field(["Ann", "Bo"], 2), "")), null).potLabel, "Pot");
  // Still nothing private: the words never name the cut, the split or who paid.
  assert.doesNotMatch(JSON.stringify(setup), /houseFee|firstPct|paid/);
});

test("rank gutter: everyone still in is ranked by lives, shared ranks as T1", () => {
  const rows = [
    { lives: 2, place: null },
    { lives: 2, place: null },
    { lives: 1, place: null },
    { lives: 0, place: 4 },
  ];
  assert.deepEqual(gutterRanks(rows, true, String), ["T1", "T1", "3", "4"]);
  assert.deepEqual(gutterRanks(rows, false, String), [null, null, null, "4"], "not while play is off");
  assert.deepEqual(gutterRanks([{ lives: 3, place: null }, { lives: 1, place: null }], true, (n) => `${n}th`), ["1th", "2th"]);
});

test("live standings fill the gutter while play is on and keep places for the podium", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di", "Ed", "Flo"], 2), rngFrom(1));
  const m = currentMatches(t).find((x) => x.table != null);
  assert.ok(m);
  t = reportWinner(t, m.id, m.a, rngFrom(3));
  const rows = standingRows(toPublic(t));
  assert.ok(rows.every((r) => r.rank !== null), "no empty gutter");
  assert.deepEqual(rows.slice(0, 5).map((r) => r.rank), ["T1", "T1", "T1", "T1", "T1"]);
  assert.equal(rows[5].rank, "6", "a plain number, as the director's standings (review 3)");
  assert.ok(rows.every((r) => r.place === null), "nobody is placed mid-event");
});

test("the Events tab and hall finder open on a city: last searched, then Home's, then Toronto", async () => {
  assert.equal(await openingCity(memoryStore()), DEFAULT_CITY);
  assert.equal(await openingCity(memoryStore({ "runout_home.city": "Hamilton" })), "Hamilton");
  assert.equal(await openingCity(memoryStore({ "runout_home.city": "Hamilton", [LAST_CITY_KEY]: "Mississauga" })), "Mississauga");
  const broken: KeyStore = {
    getItemAsync: async () => {
      throw new Error("locked");
    },
    setItemAsync: async () => undefined,
    deleteItemAsync: async () => undefined,
  };
  assert.equal(await openingCity(broken), DEFAULT_CITY);
});

test("the phone web build hides the desktop scrollbar; phones keep theirs", () => {
  assert.equal(showsScrollBar("web"), false);
  assert.equal(showsScrollBar("ios"), true);
  assert.equal(showsScrollBar("android"), true);
});
