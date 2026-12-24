import assert from "node:assert/strict";
import test from "node:test";
import { addPlayer, cancelTournament, createTournament, currentMatches, endEarly, reportWinner, start, toPublic, type Tournament } from "@runout/domain/engine";
import { followCard } from "@runout/domain/follow";
import { QUIET_MS } from "@runout/domain/lifecycle";
import { followKey, followStore } from "../components/live/follow-store.ts";
import { cents, clockTime, eventDate, when } from "../components/live/format.ts";
import {
  ALREADY_STARTED,
  CANCELLED_LINE,
  defaultTab,
  drawRounds,
  eventBanners,
  followResults,
  info,
  memberLine,
  mySignup,
  NO_SIGNUPS,
  noCopy,
  offlineBanner,
  parseEvent,
  payouts,
  resultText,
  SIGNUPS_CLOSED,
  standingRows,
  tables,
} from "../components/live/model.ts";
import type { KeyStore } from "../lib/session-store.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(names: string[], lives: number, entryFee = 20): Tournament {
  const rng = rngFrom(7);
  let t = createTournament({ name: "Thursday Lives", date: "2026-12-17", tables: 2, entryFee }, rng);
  for (const name of names) t = addPlayer(t, { name, lives }, rng);
  return t;
}

/** Plays open matches, the first-listed player winning, `n` times or until done. */
function play(t: Tournament, n = Infinity): Tournament {
  const rng = rngFrom(3);
  for (let i = 0; i < n && t.status !== "done"; i++) {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m);
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

const summary = (over: Partial<Parameters<typeof info>[1] & object> = {}) => ({
  open: true,
  cap: 16,
  name: "Thursday Lives",
  date: "2026-12-17",
  entryFee: 20,
  started: false,
  confirmed: ["Ann", "Bo", "Cy"],
  waitlisted: 0,
  ...over,
});

// ------------------------------------------------------------------ the header (acceptance 4)

test("before the draw: date, entry fee, spots left and the Sign up button", () => {
  const t = toPublic(field(["Ann", "Bo", "Cy"], 2));
  const h = info(t, summary());
  assert.equal(h.date, "Thu, Dec 17");
  assert.equal(h.entry, "$20 entry");
  assert.equal(h.pot, "$60 pot");
  assert.equal(h.spots, "13 spots left");
  assert.deepEqual(h.signedUp, ["Ann", "Bo", "Cy"]);
  assert.deepEqual(h.signup, { kind: "open" });
  assert.equal(info(t, summary({ cap: 3 })).spots, "Full");
  assert.equal(info(t, summary({ cap: 4 })).spots, "1 spot left");
  assert.equal(info(t, summary({ cap: null })).spots, null, "no limit: no count");
});

test("sign-ups closed or started replace the button with a plain line", () => {
  const setup = toPublic(field(["Ann", "Bo"], 2));
  assert.deepEqual(info(setup, summary({ open: false })).signup, { kind: "closed", text: SIGNUPS_CLOSED });
  assert.equal(SIGNUPS_CLOSED, "Sign-ups are closed for now");
  const live = toPublic(start(field(["Ann", "Bo"], 2), rngFrom(1)));
  assert.deepEqual(info(live, summary()).signup, { kind: "closed", text: ALREADY_STARTED });
  assert.equal(ALREADY_STARTED, "This tournament has already started");
  assert.deepEqual(info(setup, summary({ started: true })).signup, { kind: "closed", text: ALREADY_STARTED }, "the server's word counts too");
  assert.equal(info(live, summary()).spots, null);
  assert.deepEqual(info(setup, null).signup, { kind: "none" });
  assert.ok(NO_SIGNUPS.length > 0);
  const off = toPublic(cancelTournament(field(["Ann", "Bo"], 2), ""));
  assert.deepEqual(info(off, summary()).signup, { kind: "closed", text: CANCELLED_LINE });
});

test("the header works from the sign-up summary alone, before the copy is published", () => {
  const h = info(null, summary({ entryFee: 0 }));
  assert.equal(h.name, "Thursday Lives");
  assert.equal(h.entry, "No entry fee");
  assert.equal(h.pot, null);
  assert.equal(h.title, null);
  assert.deepEqual(h.signup, { kind: "open" });
});

test("a member price shows only when it is lower than the entry", () => {
  assert.equal(memberLine({ cents: 1500, member: true, venueName: "Shy Lounge" }, 20), "$15 for you as a member of Shy Lounge");
  assert.equal(memberLine({ cents: 1850, member: true, venueName: null }, 20), "$18.50 for you as a member");
  assert.equal(memberLine({ cents: 2000, member: false, venueName: "Shy Lounge" }, 20), null);
  assert.equal(memberLine({ cents: 2000, member: true, venueName: "Shy Lounge" }, 20), null);
  assert.equal(memberLine(null, 20), null);
});

// ------------------------------------------------------------------ banners (acceptance 5, 6)

test("a cancelled event says so, with the reason", () => {
  const t = toPublic(cancelTournament(field(["Ann", "Bo"], 2), "Venue flooded"));
  const [b] = eventBanners(t, Date.now());
  assert.equal(b.kind, "cancelled");
  assert.equal(b.title, "This event was cancelled");
  assert.ok(b.body.includes("Venue flooded"));
});

test("a finished event shows the winner and runner-up; an ended one who split", () => {
  const done = toPublic(play(start(field(["Ann", "Bo", "Cy", "Di"], 1), rngFrom(1))));
  const [b] = eventBanners(done, done.updatedAt);
  assert.equal(b.kind, "finished");
  const rows = standingRows(done);
  assert.equal(b.title, `Winner: ${rows[0].name}`);
  assert.equal(b.body[0], `Runner-up: ${rows[1].name}`);
  assert.deepEqual(rows.map((r) => r.note), ["Winner", "2nd", "Out", "Out"]);
  assert.deepEqual(rows.map((r) => r.place), ["1st", "2nd", "3rd", "4th"]);

  const ended = toPublic(endEarly(start(field(["Ann", "Bo", "Cy", "Di"], 2), rngFrom(5)), "Bar closing"));
  const [e] = eventBanners(ended, ended.updatedAt);
  assert.equal(e.kind, "ended");
  assert.equal(e.title, "Ended early: Ann, Bo, Cy and Di");
  assert.ok(e.body.includes("Bar closing"));
});

test("no change for 12 hours shows the may-not-be-up-to-date banner", () => {
  const t = toPublic(start(field(["Ann", "Bo"], 2), rngFrom(1)));
  assert.deepEqual(eventBanners(t, t.updatedAt + QUIET_MS - 1), []);
  const [b] = eventBanners(t, t.updatedAt + QUIET_MS, true);
  assert.equal(b.kind, "quiet");
  assert.equal(b.title, "This may not be up to date");
  assert.match(b.body[0], /^Nothing has changed since /);
});

test("offline keeps the last data and says when it was last updated, in the phone's clock", () => {
  const at = new Date(2026, 11, 17, 20, 5).getTime();
  assert.equal(offlineBanner(null, 3, at), null, "nothing shown yet: the screen has its own message");
  assert.equal(offlineBanner(at, 0, at), null);
  assert.equal(offlineBanner(at, 1, at + 5000, true)?.title, "Offline, last updated 8:05 PM");
  assert.equal(offlineBanner(at, 1, at + 5000, false)?.title, "Offline, last updated 20:05");
  assert.equal(offlineBanner(at, 4, at + 86_400_000, true)?.title, "Offline, last updated Dec 17, 8:05 PM");
});

test("times and dates are written the same on every phone", () => {
  const morning = new Date(2026, 0, 5, 9, 7).getTime();
  const midnight = new Date(2026, 0, 5, 0, 30).getTime();
  const noon = new Date(2026, 0, 5, 12, 0).getTime();
  assert.equal(clockTime(morning, true), "9:07 AM");
  assert.equal(clockTime(morning, false), "09:07");
  assert.equal(clockTime(midnight, true), "12:30 AM");
  assert.equal(clockTime(noon, true), "12:00 PM");
  assert.equal(when(morning, morning + 1000, true), "9:07 AM");
  assert.equal(eventDate("2026-12-17"), "Thu, Dec 17");
  assert.equal(eventDate("next Friday"), "next Friday");
  assert.equal(eventDate("2026-02-31"), "2026-02-31");
  assert.equal(cents(1850), "$18.50");
  assert.equal(cents(120000), "$1,200");
});

// ------------------------------------------------------------------ the tabs (acceptance 1)

test("Tables matches the web's round board: who is on, who is next, the bye, results", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di", "Ed"], 2), rngFrom(1));
  t = play(t, 1);
  const v = tables(toPublic(t));
  assert.equal(v.live, true);
  assert.ok(v.playing.length >= 1 && v.playing.length <= 2, "at most one match per table");
  assert.deepEqual(
    v.playing.map((m) => m.table),
    [...v.playing.map((m) => m.table)].sort((a, b) => a - b),
    "lowest table first",
  );
  assert.equal(v.played.length, 1);
  assert.match(`${v.played[0].winner} beat ${v.played[0].loser}`, /^\w+ beat \w+$/);
  assert.ok(v.bye, "five players: one bye");
  const total = v.playing.length + v.next.length + v.played.length;
  assert.equal(total, 2, "five players make two matches and a bye");

  const setup = tables(toPublic(field(["Ann", "Bo"], 2)));
  assert.equal(setup.live, false);
  assert.match(setup.idle ?? "", /round 1 draw/);
  assert.equal(tables(toPublic(cancelTournament(field(["Ann", "Bo"], 2), ""))).idle, "Nobody is on a table. This event was cancelled.");
});

test("Draw lists every round newest first, bye first then each match", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di", "Ed"], 1), rngFrom(1));
  t = play(t, 2);
  const rounds = drawRounds(toPublic(t));
  assert.ok(rounds.length >= 2);
  assert.deepEqual(
    rounds.map((r) => r.round),
    [...rounds.map((r) => r.round)].sort((a, b) => b - a),
  );
  const first = rounds.at(-1)!;
  assert.equal(first.title, "Round 1 draw");
  assert.equal(first.slots[0].label, "Bye");
  assert.equal(first.slots.length, 3);
  assert.deepEqual(
    first.slots.slice(1).map((s) => s.label),
    ["Match 1", "Match 2"],
  );
  assert.match(first.rule, /one card is drawn first for the bye/);
  assert.deepEqual(drawRounds(toPublic(field(["Ann"], 1))), []);
});

test("a 64-player draw is 32 two-name rows", () => {
  const names = Array.from({ length: 64 }, (_, i) => `Player ${i + 1}`);
  const [r] = drawRounds(toPublic(start(field(names, 2), rngFrom(9))));
  assert.equal(r.slots.length, 32);
  assert.ok(r.slots.every((s) => s.names.length === 2));
  assert.equal(new Set(r.slots.flatMap((s) => s.names)).size, 64, "everyone once");
});

test("Payouts: the pot as the web counts it, and who is paid once play is over", () => {
  const live = toPublic(start(field(["Ann", "Bo", "Cy", "Di"], 1, 25), rngFrom(1)));
  const p = payouts(live, { cents: 2000, member: true, venueName: "Shy Lounge" });
  assert.equal(p.entry, "$25");
  assert.equal(p.entrants, 4);
  assert.equal(p.pot, "$100");
  assert.equal(p.member, "$20 for you as a member of Shy Lounge");
  assert.equal(p.result, null);

  const done = toPublic(play(start(field(["Ann", "Bo", "Cy", "Di"], 1), rngFrom(1))));
  const rows = standingRows(done);
  assert.deepEqual(payouts(done, null).result, { kind: "placed", winner: rows[0].name, runnerUp: rows[1].name });

  const ended = toPublic(endEarly(start(field(["Ann", "Bo"], 2), rngFrom(5)), ""));
  assert.deepEqual(payouts(ended, null).result, { kind: "split", names: ["Ann", "Bo"] });
  assert.equal(payouts(toPublic(field(["Ann"], 1, 0)), null).entry, "No entry fee");
  assert.match(payouts(toPublic(cancelTournament(field(["Ann", "Bo"], 2), "")), null).note, /check with the host/);
});

test("the payouts view never needs the private cut, split or who paid", () => {
  const full = start(field(["Ann", "Bo"], 2), rngFrom(1));
  const p = payouts(toPublic(full), null);
  const text = JSON.stringify(p);
  assert.ok(!text.includes(full.seed));
  assert.ok(!/houseFee|firstPct|paid/.test(text));
});

test("the screen opens on Tables while play is on, Standings otherwise", () => {
  assert.equal(defaultTab(toPublic(start(field(["Ann", "Bo"], 2), rngFrom(1)))), "tables");
  assert.equal(defaultTab(toPublic(field(["Ann", "Bo"], 2))), "standings");
  assert.equal(defaultTab(toPublic(play(start(field(["Ann", "Bo"], 1), rngFrom(1))))), "standings");
});

// ------------------------------------------------------------------ reading the copy (acceptance 8)

test("team events are told apart; a director's full copy is stripped; junk is not an event", () => {
  assert.deepEqual(parseEvent({ kind: "team", name: "Doubles", updatedAt: 5 }), { kind: "team", name: "Doubles", updatedAt: 5 });
  const full = start(field(["Ann", "Bo"], 2), rngFrom(1));
  const e = parseEvent(full);
  assert.ok(e?.kind === "lives");
  assert.ok(!JSON.stringify(e).includes(full.seed), "the seed never reaches the screen");
  assert.equal(parseEvent(null), null);
  assert.equal(parseEvent({ name: "no players" }), null);
});

// ------------------------------------------------------------------ follow a player (acceptance 7)

test("following a player lists their results newest first", () => {
  let t = start(field(["Ann", "Bo", "Cy", "Di"], 2), rngFrom(1));
  t = play(t, 3);
  const pub = toPublic(t);
  const someone = pub.matches.find((m) => m.winner)!.a;
  const results = followResults(pub, someone);
  assert.ok(results.length >= 1);
  assert.deepEqual(
    results.map((r) => r.round),
    [...results.map((r) => r.round)].sort((a, b) => b - a),
  );
  assert.match(resultText(results[0]), /^Round \d+: (beat|lost to) \w+$/);
  assert.match(followCard(pub, someone).text, /table|Up next|Waiting|Bye|Out|Winner/);
  assert.deepEqual(followResults(pub, "nobody"), []);
});

test("the followed player is kept on this phone only, one per event", async () => {
  const saved = new Map<string, string>();
  const store: KeyStore = {
    getItemAsync: async (k) => saved.get(k) ?? null,
    setItemAsync: async (k, v) => void saved.set(k, v),
    deleteItemAsync: async (k) => void saved.delete(k),
  };
  const follow = followStore(store);
  assert.equal(await follow.get("abc123"), null);
  await follow.set("abc123", "p1x9");
  assert.equal(await follow.get("abc123"), "p1x9");
  assert.equal(await follow.get("other1"), null);
  assert.deepEqual([...saved.keys()], ["runout_follow.abc123"]);
  assert.match(followKey("a:b"), /^[A-Za-z0-9._-]+$/, "a key the secure store accepts");
  await follow.set("abc123", null);
  assert.equal(saved.size, 0);
  saved.set(followKey("abc123"), "not a player id!");
  assert.equal(await follow.get("abc123"), null, "anything else in the store is ignored");

  const broken: KeyStore = {
    getItemAsync: async () => Promise.reject(new Error("locked")),
    setItemAsync: async () => Promise.reject(new Error("locked")),
    deleteItemAsync: async () => Promise.reject(new Error("locked")),
  };
  assert.equal(await followStore(broken).get("abc123"), null);
  await followStore(broken).set("abc123", "p1");
});

// ---------------------------------------------------------------- QA PH1-1, PH1-2

test("PH1-2: a phone that signed up is told it's in, not offered Sign up again", () => {
  assert.deepEqual(mySignup(["Ann", "Nia Nextupqa"], null), { kind: "none" }, "no saved code: the Sign up button stays");
  assert.deepEqual(mySignup(["Ann", "Nia Nextupqa"], { name: "Nia Nextupqa" }), { kind: "in", text: "You're in as Nia Nextupqa" });
  assert.deepEqual(mySignup(["nia nextupqa "], { name: " Nia Nextupqa" }), { kind: "in", text: "You're in as Nia Nextupqa" }, "case and spaces don't matter");
  const waiting = mySignup(["Ann"], { name: "Wanda Waitqa" });
  assert.equal(waiting.kind, "saved", "a code whose name isn't confirmed (waiting list) never reads as in");
  assert.equal(waiting.text, "You signed up on this phone as Wanda Waitqa");
});

test("PH1-1: an id with no public copy and no sign-up list is Not found, not 'not published yet'", () => {
  assert.equal(noCopy({ load: "missing", summary: null, summaryRead: true }), "not-found");
  assert.equal(noCopy({ load: "missing", summary: null, summaryRead: false }), "loading", "a failed summary read decides nothing");
  assert.equal(noCopy({ load: "loading", summary: null, summaryRead: false }), "loading");
  assert.equal(noCopy({ load: "error", summary: null, summaryRead: false }), "error");
  assert.equal(noCopy({ load: "unreadable", summary: null, summaryRead: true }), "unreadable");
});
