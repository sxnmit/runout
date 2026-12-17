import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, adjustLives, cancelTournament, createTournament, updateSettings, currentDraw, endEarly, finishWith, matchesOnTables, matchesWaiting, reportWinner, standings, start, toPublic, type PublicTournament, type Tournament } from "../src/engine.ts";
import { calledTitle, calledTo, followCard, followChoices, followState, nameMatches, ordinal } from "../src/follow.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(players: number, tables: number, seed = 1): Tournament {
  const rng = rngFrom(seed * 97 + players);
  let t = createTournament({ name: "Thursday Lives", tables }, rng);
  for (let i = 0; i < players; i++) t = addPlayer(t, { name: `P${i + 1}`, rating: 400 + i * 30, paid: i % 2 === 0 }, rng);
  return t;
}

const pub = (t: Tournament): PublicTournament => toPublic(t);
const nameOf = (t: Tournament, id: string) => t.players.find((p) => p.id === id)?.name;

test("ordinals read the way people say them", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th"]);
});

test("before the start the card waits for the round 1 draw and shows starting lives", () => {
  const t = field(5, 2);
  const card = followCard(pub(t), t.players[0].id);
  assert.equal(card.state.kind, "setup");
  assert.equal(card.text, "Waiting for the round 1 draw");
  assert.equal(card.name, "P1");
  assert.equal(card.lives, "4 lives");
});

test("a player on a table: 'On table N vs <opponent>, now', with lives left", () => {
  const rng = rngFrom(3);
  const t = start(field(9, 2), rng);
  const m = matchesOnTables(t)[1];
  const card = followCard(pub(t), m.a);
  assert.equal(card.text, `On table ${m.table} vs ${nameOf(t, m.b)}, now`);
  const lives = t.players.find((p) => p.id === m.a)?.lives;
  assert.equal(card.lives, lives === 1 ? "1 life left" : `${lives} lives left`);
  // The other side of the same match reads the same table and the first player as opponent.
  assert.equal(followCard(pub(t), m.b).text, `On table ${m.table} vs ${nameOf(t, m.a)}, now`);
});

test("waiting matches give the place in line from the order matches wait for a table", () => {
  const rng = rngFrom(4);
  // Eleven players, two tables: five matches, two on tables, three waiting, one bye.
  const t = start(field(11, 2), rng);
  const waiting = matchesWaiting(t);
  assert.equal(waiting.length, 3);
  assert.equal(followCard(pub(t), waiting[0].a).text, `Up next vs ${nameOf(t, waiting[0].b)}, 1st in line`);
  assert.equal(followCard(pub(t), waiting[1].b).text, `Up next vs ${nameOf(t, waiting[1].a)}, 2nd in line`);
  assert.equal(followCard(pub(t), waiting[2].a).text, `Up next vs ${nameOf(t, waiting[2].b)}, 3rd in line`);
  const s = followState(pub(t), waiting[1].a);
  assert.equal(s.kind === "waiting" && s.opponent, nameOf(t, waiting[1].b));

  // When table 1 finishes, the first waiting match takes it and everyone moves up one.
  const first = matchesOnTables(t)[0];
  const after = reportWinner(t, first.id, first.a, rng);
  assert.equal(followCard(pub(after), waiting[0].a).text, `On table ${first.table} vs ${nameOf(t, waiting[0].b)}, now`);
  assert.equal(followCard(pub(after), waiting[1].a).text, `Up next vs ${nameOf(t, waiting[1].b)}, 1st in line`);
  assert.equal(followCard(pub(after), waiting[2].a).text, `Up next vs ${nameOf(t, waiting[2].b)}, 2nd in line`);
});

test("the player sitting out reads 'Bye this round'", () => {
  const t = start(field(9, 2), rngFrom(5));
  const bye = currentDraw(t)?.bye;
  assert.ok(bye);
  assert.equal(followCard(pub(t), bye).text, "Bye this round");
});

test("a player whose match is over waits for the next draw", () => {
  const rng = rngFrom(6);
  // Eight players, four tables: everyone plays at once, so the round stays open after one result.
  const t = start(field(8, 4), rng);
  const m = matchesOnTables(t)[0];
  const after = reportWinner(t, m.id, m.a, rng);
  assert.equal(followCard(pub(after), m.a).text, "Waiting for the next draw");
  // The loser still has lives, so waits too.
  const loser = after.players.find((p) => p.id === m.b);
  assert.ok(loser && loser.lives > 0);
  assert.equal(followCard(pub(after), m.b).text, "Waiting for the next draw");
});

test("a player who is out reads 'Out, Nth of M', from the order players went out", () => {
  const rng = rngFrom(7);
  let t = start(field(18, 9), rng);
  // Eighteen players on nine tables all play at once. Three results, then the three losers go out
  // (some may already be out from the result): the first out places 18th, the next 17th, then 16th.
  for (const m of matchesOnTables(t).slice(0, 3)) t = reportWinner(t, m.id, m.a, rng);
  const losers = t.matches.filter((m) => m.winner).map((m) => (m.winner === m.a ? m.b : m.a));
  for (const id of losers) if ((t.players.find((p) => p.id === id)?.lives ?? 0) > 0) t = adjustLives(t, id, -10);
  const byOut = t.players.filter((p) => p.out != null).sort((a, b) => (a.out ?? 0) - (b.out ?? 0));
  assert.equal(byOut.length, 3);
  assert.equal(followCard(pub(t), byOut[0].id).text, "Out, 18th of 18");
  assert.equal(followCard(pub(t), byOut[1].id).text, "Out, 17th of 18");
  assert.equal(followCard(pub(t), byOut[2].id).text, "Out, 16th of 18");
  assert.equal(followCard(pub(t), losers[0]).lives, null);
});

function playOut(t0: Tournament, rng: () => number): Tournament {
  let t = t0;
  while (t.status === "running") {
    const m = matchesOnTables(t)[0];
    t = reportWinner(t, m.id, rng() < 0.5 ? m.a : m.b, rng);
  }
  return t;
}

test("when it's over: the last one standing reads 'Winner', the rest their place", () => {
  const rng = rngFrom(8);
  const t = playOut(start(field(7, 2), rng), rng);
  assert.equal(t.status, "done");
  const winner = t.players.find((p) => p.lives > 0);
  assert.ok(winner);
  const card = followCard(pub(t), winner.id);
  assert.equal(card.text, "Winner");
  assert.match(card.lives ?? "", /^\d+ (life|lives) left$/);
  const runnerUp = t.players.find((p) => p.out === t.outSeq);
  assert.ok(runnerUp);
  assert.equal(followCard(pub(t), runnerUp.id).text, "Out, 2nd of 7");
  const firstOut = t.players.find((p) => p.out === 1);
  assert.ok(firstOut);
  assert.equal(followCard(pub(t), firstOut.id).text, "Out, 7th of 7");
});

test("a player who was removed is no longer in the event", () => {
  const t = field(4, 2);
  assert.equal(followCard(pub(t), "nobody").text, "No longer in this event");
  assert.equal(followCard(pub(t), "nobody").lives, null);
});

test("a call is counted only when the player newly goes to a table", () => {
  const rng = rngFrom(4);
  const t = start(field(11, 2), rng);
  const waitingFirst = matchesWaiting(t)[0];
  const before = followState(pub(t), waitingFirst.a);
  // The first copy a page sees is never a call, even when the player is already on a table.
  assert.equal(calledTo(null, followState(pub(t), matchesOnTables(t)[0].a)), null);
  // Same state on the next refresh: nothing happens.
  assert.equal(calledTo(before, followState(pub(t), waitingFirst.a)), null);

  const onTable = matchesOnTables(t)[0];
  const after = reportWinner(t, onTable.id, onTable.a, rng);
  const now = followState(pub(after), waitingFirst.a);
  assert.equal(calledTo(before, now), onTable.table);
  assert.equal(calledTitle(onTable.table ?? 0), `Table ${onTable.table}: you're up`);
  // A refresh with the player still on that table is not a second call.
  assert.equal(calledTo(now, followState(pub(after), waitingFirst.a)), null);
  // A different player's result changes nothing for this one.
  const other = matchesOnTables(after).find((m) => m.id !== waitingFirst.id);
  assert.ok(other);
  const later = reportWinner(after, other.id, other.b, rng);
  assert.equal(calledTo(now, followState(pub(later), waitingFirst.a)), null);
  // From a bye or between rounds straight onto a table (a new round's draw) is a call.
  assert.equal(calledTo({ kind: "bye" }, now), onTable.table);
  assert.equal(calledTo({ kind: "between" }, now), onTable.table);
  // A new match on the same table number (next round) is a call too.
  assert.equal(calledTo({ kind: "playing", matchId: "older", table: onTable.table ?? 0, opponent: "X" }, now), onTable.table);
  // Leaving a table is never a call.
  assert.equal(calledTo(now, { kind: "between" }), null);
});

test("search finds a name by any part of it, ignoring case and accents", () => {
  assert.equal(nameMatches("José Álvarez", "jose"), true);
  assert.equal(nameMatches("José Álvarez", "ALV"), true);
  assert.equal(nameMatches("José Álvarez", "varez"), true);
  assert.equal(nameMatches("José Álvarez", "  "), true);
  assert.equal(nameMatches("José Álvarez", "maria"), false);
});

test("two players with the same name are separate choices, each picked by id with lives shown", () => {
  const rng = rngFrom(10);
  let t = createTournament({ name: "Lives", tables: 2 }, rng);
  t = addPlayer(t, { name: "Alex W.", rating: 650, paid: true }, rng);
  // addPlayer refuses a second Alex W. without a note (#166), but an event
  // saved before that rule, or a started one from an older tab, can hold two.
  const other = addPlayer(createTournament({ name: "Lives", tables: 2 }, rng), { name: "Alex W.", rating: 380, paid: true }, rng);
  t = { ...t, players: [...t.players, other.players[0]] };
  t = addPlayer(t, { name: "Sam R.", rating: 500, paid: true }, rng);
  const choices = followChoices(pub(t), "alex");
  assert.equal(choices.length, 2);
  assert.notEqual(choices[0].id, choices[1].id);
  assert.deepEqual(choices.map((c) => c.lives).sort(), [1, 5]);
  assert.deepEqual(followChoices(pub(t)).map((c) => c.name), ["Alex W.", "Alex W.", "Sam R."]);
  // Following one by id never reads the other one's state.
  const [a, b] = t.players;
  assert.equal(followCard(pub(t), a.id).lives, "1 life");
  assert.equal(followCard(pub(t), b.id).lives, "5 lives");
});

test("the card is built from the public copy alone and carries nothing private", () => {
  const rng = rngFrom(11);
  const t = start(field(9, 2), rng);
  const copy = pub(t);
  for (const p of t.players) {
    const shown = JSON.stringify([followCard(copy, p.id), followChoices(copy)]);
    for (const secret of [t.seed, "paid", "rating", "registrationId"]) assert.equal(shown.includes(secret), false, secret);
  }
});

// End early (#131) and finishing with a named result (#250) both leave the
// event "done" with more than one player still in. Only a sole first place in
// the standings is a winner.

/** A running event a few results in, with at least four players still in. */
function midway(seed: number): Tournament {
  const rng = rngFrom(seed);
  let t = start(field(8, 2), rng);
  for (const m of matchesOnTables(t).slice(0, 2)) t = reportWinner(t, m.id, m.a, rng);
  return t;
}

test("after End early, everyone still in reads 'Play stopped early, prize split', not Winner", () => {
  const t = endEarly(midway(11), "Hall closing");
  const still = t.players.filter((p) => p.lives > 0);
  assert.ok(still.length >= 2);
  for (const p of still) assert.equal(followCard(pub(t), p.id).text, "Play stopped early, prize split");
  const out = t.players.find((p) => p.lives === 0);
  if (out) assert.match(followCard(pub(t), out.id).text, /^Out, \d+(st|nd|rd|th) of 8$/);
});

test("after a finish with a named result: the winner reads Winner, the runner-up their place, the rest still in no place", () => {
  const t0 = midway(12);
  const [w, r, ...rest] = t0.players.filter((p) => p.lives > 0);
  assert.ok(w && r && rest.length > 0);
  const t = finishWith(t0, w.id, r.id, "Final played at the bar");
  assert.equal(followCard(pub(t), w.id).text, "Winner");
  assert.equal(followCard(pub(t), r.id).text, "Finished 2nd of 8");
  for (const p of rest) assert.equal(followCard(pub(t), p.id).text, "Still in at the finish");
  // Without a runner-up named, nobody still in but the winner gets a place.
  const solo = finishWith(updateSettings(t0, { firstPct: 100 }), w.id, null);
  assert.equal(followCard(pub(solo), r.id).text, "Still in at the finish");
});

test("a cancelled event shows as cancelled and never as on a table", () => {
  const t0 = midway(13);
  const onTable = matchesOnTables(t0)[0];
  assert.ok(onTable);
  assert.equal(followState(pub(t0), onTable.a).kind, "playing");
  const t = cancelTournament(t0, "Power cut");
  assert.deepEqual(followState(pub(t), onTable.a), { kind: "cancelled" });
  assert.equal(followCard(pub(t), onTable.a).text, "This event is cancelled");
  assert.equal(calledTo(followState(pub(t0), onTable.b), followState(pub(t), onTable.b)), null);
});

// The mechanical check for this bug class: over many events and every way an
// event can end, the card never says Winner for anyone but a sole first place
// in the standings, so the card and the standings can't disagree again.
test("check: Winner on the card only ever matches a sole first place in the standings", () => {
  let checked = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const rng = rngFrom(seed * 31);
    const base = midway(seed);
    const alive = base.players.filter((p) => p.lives > 0);
    const endings: Tournament[] = [
      playOut(base, rng),
      endEarly(base, ""),
      finishWith(base, alive[0].id, alive[1].id),
      finishWith(updateSettings(base, { firstPct: 100 }), alive[alive.length - 1].id, null),
      cancelTournament(base, ""),
    ];
    for (const t of endings) {
      const p = pub(t);
      const firsts = standings(p).filter((s) => s.place === 1).map((s) => s.player.id);
      const winners = t.players.filter((pl) => followState(p, pl.id).kind === "winner").map((pl) => pl.id);
      const expected = t.cancelled || t.ended || firsts.length !== 1 ? [] : firsts;
      assert.deepEqual(winners, expected, `seed ${seed}, ${t.ended ? "ended" : t.finished ? "finished" : t.cancelled ? "cancelled" : "played out"}`);
      assert.ok(winners.length <= 1);
      checked++;
    }
  }
  assert.equal(checked, 125);
});
