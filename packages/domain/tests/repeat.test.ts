import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  adjustLives,
  createTournament,
  livesForRating,
  payouts,
  reportWinner,
  setPaid,
  start,
  updateSettings,
  type Tournament,
} from "../src/engine.ts";
import { addRegistrations, type Registration } from "../src/signup.ts";
import { addRegulars, lastTime, nameKey, nextWeek, regularsToAdd, runAgain } from "../src/repeat.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const registration = (id: string, name: string, fargoRating: number | null): Registration => ({
  id,
  playerId: `p-${id}`,
  name,
  phone: "416-555-0101",
  email: "player@example.com",
  fargoId: "12345",
  fargoRating,
  skill: null,
  status: "confirmed",
  at: 1,
});

/** Last week's event, finished: money settings changed from the defaults, sign-ups, paid flags, results. */
function lastWeek(): Tournament {
  const rng = rngFrom(3);
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-11", entryFee: 25, tables: 3 }, rng);
  t = updateSettings(t, { houseFee: 4, firstPct: 65, depositToHold: true });
  t = addRegistrations(t, [registration("r1", "Ann Lee", 640)]);
  t = addPlayer(t, { name: "Ben Ortiz", rating: 520, paid: true }, rng);
  t = addPlayer(t, { name: "Cara Diaz", rating: null, lives: 5, paid: false }, rng);
  t = addPlayer(t, { name: "Dan Wu", rating: 455, paid: true }, rng);
  // The director gave Dan an extra life by hand before the start.
  t = adjustLives(t, t.players[3].id, 1);
  t = start(t, rng);
  while (t.status === "running") {
    const m = t.matches.find((x) => x.table != null && !x.winner);
    if (!m) break;
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

test("next week's date is seven days on, across month and year ends", () => {
  assert.equal(nextWeek("2026-12-11", "2026-12-12"), "2026-12-18");
  assert.equal(nextWeek("2026-12-28", "2026-12-28"), "2027-01-04");
  assert.equal(nextWeek("2027-02-25", "2027-02-25"), "2027-03-04");
  assert.equal(nextWeek("2028-02-25", "2028-02-25"), "2028-03-03");
});

test("next week's date is today when seven days on has already passed, or the old date is missing", () => {
  assert.equal(nextWeek("2026-11-01", "2026-12-16"), "2026-12-16");
  assert.equal(nextWeek("2026-12-09", "2026-12-16"), "2026-12-16");
  assert.equal(nextWeek("", "2026-12-16"), "2026-12-16");
  assert.equal(nextWeek("not a date", "2026-12-16"), "2026-12-16");
  assert.equal(nextWeek("2026-02-31", "2026-12-16"), "2026-12-16");
});

test("run again copies name, tables, fee, house cut, split and deposit note, and nothing else", () => {
  const old = lastWeek();
  assert.equal(old.status, "done");
  const before = JSON.stringify(old);
  const t = runAgain(old, "2026-12-16", rngFrom(99));

  assert.deepEqual(
    [t.name, t.tables, t.entryFee, t.houseFee, t.firstPct, t.depositToHold],
    [old.name, old.tables, old.entryFee, old.houseFee, old.firstPct, true],
  );
  assert.equal(t.date, "2026-12-18");
  // New identity, a fresh start.
  assert.notEqual(t.id, old.id);
  assert.notEqual(t.seed, old.seed);
  assert.equal(t.status, "setup");
  assert.equal(t.round, 0);
  assert.equal(t.outSeq, 0);
  assert.deepEqual([t.players, t.matches, t.draws], [[], [], []]);
  // The old event is untouched.
  assert.equal(JSON.stringify(old), before);
});

test("run again copies money settings as stored, so the payout maths gives the same split", () => {
  const old = lastWeek();
  const t = runAgain(old, "2026-12-16", rngFrom(5));
  // With the same players, both events work out the same pot, cut and split.
  const same = old.players.reduce((x, p) => addPlayer(x, { name: p.name, rating: p.rating, paid: p.paid }), t);
  const [a, b] = [payouts(old), payouts(same)];
  assert.deepEqual([b.expected, b.house, b.first, b.second], [a.expected, a.house, a.first, a.second]);
});

test("run again leaves the deposit note off when it was off", () => {
  const old = createTournament({ name: "Wed", date: "2026-12-09" }, rngFrom(1));
  const t = runAgain(old, "2026-12-16", rngFrom(2));
  assert.notEqual(t.depositToHold, true);
  assert.equal(t.date, "2026-12-16");
});

test("last time's list has name, rating and lives only, never registrations, paid flags or results", () => {
  const list = lastTime(lastWeek());
  assert.deepEqual(list, [
    { name: "Ann Lee", rating: 640, lives: livesForRating(640) },
    { name: "Ben Ortiz", rating: 520, lives: livesForRating(520) },
    // Unrated: the chart's 3, not the 5 the director gave last time.
    { name: "Cara Diaz", rating: null, lives: 3 },
    // Rated: from the chart, not last week's hand adjustment.
    { name: "Dan Wu", rating: 455, lives: livesForRating(455) },
  ]);
  for (const r of list) assert.deepEqual(Object.keys(r).sort(), ["lives", "name", "rating"]);
  const text = JSON.stringify(list);
  for (const leak of ["555", "example.com", "12345", "r1", "registrationId", "paid"]) assert.equal(text.includes(leak), false, leak);
});

test("last time's list shows a repeated name once", () => {
  let old = createTournament({}, rngFrom(4));
  old = addPlayer(old, { name: "Ann Lee", rating: 500 });
  old = addPlayer(old, { name: "Ann Lee 2", rating: 600 });
  // addPlayer refuses a name already on the list (#166): last week's copy may be older than that rule.
  old = { ...old, players: old.players.map((p) => (p.name === "Ann Lee 2" ? { ...p, name: "  ann   LEE " } : p)) };
  assert.deepEqual(lastTime(old), [{ name: "Ann Lee", rating: 500, lives: livesForRating(500) }]);
});

test("names match after trimming, collapsing spaces and ignoring case", () => {
  assert.equal(nameKey("  Ann   Lee "), nameKey("ann lee"));
  assert.notEqual(nameKey("Ann Lee"), nameKey("Ann Leer"));
});

test("adding last time's players gives lives from the chart, unpaid, and no duplicate names", () => {
  const list = lastTime(lastWeek());
  let t = runAgain(lastWeek(), "2026-12-16", rngFrom(8));
  t = addPlayer(t, { name: "ben ortiz", rating: 300 });
  assert.deepEqual(
    regularsToAdd(t, list).map((r) => r.name),
    ["Ann Lee", "Cara Diaz", "Dan Wu"],
  );

  // One tap.
  t = addRegulars(t, [list[0]]);
  const ann = t.players.find((p) => p.name === "Ann Lee");
  assert.ok(ann);
  assert.deepEqual([ann.rating, ann.lives, ann.startLives, ann.paid, ann.registrationId], [640, 1, 1, false, undefined]);

  // A double tap adds nobody twice.
  const again = addRegulars(t, [list[0]]);
  assert.equal(again.players.length, t.players.length);

  // Add all: everyone not already in, Ben skipped because the name is taken.
  t = addRegulars(t, regularsToAdd(t, list));
  assert.deepEqual(t.players.map((p) => p.name).sort(), ["Ann Lee", "Cara Diaz", "Dan Wu", "ben ortiz"]);
  assert.deepEqual(
    t.players.map((p) => [p.name, p.lives]),
    [
      ["ben ortiz", livesForRating(300)],
      ["Ann Lee", 1],
      ["Cara Diaz", 3],
      ["Dan Wu", livesForRating(455)],
    ],
  );
  assert.equal(regularsToAdd(t, list).length, 0);
  // Add all again changes nothing.
  assert.equal(addRegulars(t, list).players.length, 4);
  assert.ok(t.players.every((p) => !p.paid));
});

test("last time's players can only be added before the start", () => {
  let t = runAgain(lastWeek(), "2026-12-16", rngFrom(9));
  t = addRegulars(t, lastTime(lastWeek()));
  t = setPaid(t, t.players[0].id, true);
  const running = start(t, rngFrom(10));
  assert.throws(() => addRegulars(running, [{ name: "New Person", rating: 500, lives: 3 }]), /before the start/);
});

// Same names (#166, #278): quick-add uses the one same-name rule every add uses, so a
// regular whose name the list already has by that rule is skipped, never refused with no
// note field to answer it. Each pair below matched addPlayer's rule but not quick-add's old one.
test("quick-add skips a name the player list has by the shared same-name rule, and never throws", () => {
  const clashes: [string, string][] = [
    ["Strauß", "STRAUSS"],
    ["Ann Lee", "\u0410nn Lee"],
    ["Ann Lee", "Ann\u200b Lee"],
    ["Ann Lee", "\uff21nn Lee"],
    ["Ann Lee", "Ann\u2800Lee"],
  ];
  for (const [listed, regular] of clashes) {
    let t = runAgain(lastWeek(), "2026-12-16", rngFrom(21));
    t = addPlayer(t, { name: listed, rating: 500 });
    const list = [{ name: regular, rating: 500, lives: livesForRating(500) }];
    assert.deepEqual(regularsToAdd(t, list), [], JSON.stringify(regular));
    const after = addRegulars(t, list);
    assert.deepEqual(after.players.map((p) => p.name), [listed], JSON.stringify(regular));
  }
  // Last time's list itself has each such name once.
  let old = runAgain(lastWeek(), "2026-12-16", rngFrom(22));
  old = addPlayer(old, { name: "Strauß", rating: 500 });
  old = { ...old, players: [...old.players, { ...old.players[0], id: "older", name: "STRAUSS" }] };
  assert.equal(lastTime(old).length, 1);
});
