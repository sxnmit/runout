import test from "node:test";
import assert from "node:assert/strict";
import { drawSheetLines, drawSheetText, drawSheetTitle, sheetDay } from "../src/director/draw-sheet.ts";
import { livesBoard } from "../src/board.ts";
import { addPlayer, cancelTournament, createTournament, endEarly, finishWith, reportWinner, start, toPublic, type Tournament } from "../src/engine.ts";

/** A fixed sequence, so every draw is the same on every run. */
function seq(seed = 7) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

function event(names: string[], tables = 2): Tournament {
  const rng = seq();
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-26", tables, entryFee: 30 }, rng);
  for (const [i, name] of names.entries()) {
    t = addPlayer(t, { name, lives: 2, paid: i % 2 === 0, registrationId: `reg-${i}` }, rng);
  }
  return t;
}

const FIVE = ["Ann Lee", "Bob Ray", "Cal Diaz", "Dee Fox", "Eve Gray"];

test("before play: who is signed up, numbered, with the day", () => {
  const text = drawSheetText(event(FIVE));
  assert.deepEqual(text.trimEnd().split("\n"), [
    "Friday 9-Ball Lives",
    "Sat, Dec 26, 2026 · Sign-up · 5 signed up",
    "",
    "Signed up (5)",
    "1. Ann Lee",
    "2. Bob Ray",
    "3. Cal Diaz",
    "4. Dee Fox",
    "5. Eve Gray",
  ]);
  assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"));
  assert.match(drawSheetText(event([])), /Nobody has signed up yet\./);
});

test("in play: every table, the matches waiting in order, the bye, and everyone's lives, exactly as the hall's board has them", () => {
  // Five players on one table: two matches (one on the table, one waiting) and a bye.
  const t = start(event(FIVE, 1), seq(3));
  const board = livesBoard(toPublic(t));
  const lines = drawSheetLines(toPublic(t));
  assert.equal(lines[1], "Sat, Dec 26, 2026 · Round 1 · 5 of 5 left");
  const at = (heading: string) => lines.indexOf(heading);
  assert.ok(at("On the tables") > 0);
  const vs = (m: (typeof board.next)[number]) => m.sides.map((s) => `${s.name} (${s.lives === 1 ? "1 life" : `${s.lives} lives`})`).join(" vs ");
  assert.equal(lines[at("On the tables") + 1], `Table 1: ${vs(board.tables[0].match!)}`);
  assert.deepEqual(lines.slice(at("Waiting for a table, in order") + 1, at("Waiting for a table, in order") + 1 + board.next.length), board.next.map((m, i) => `${i + 1}. ${vs(m)}`));
  assert.ok(!lines.includes("Played this round"), "nothing played yet");
  assert.equal(board.byes.length, 1);
  assert.ok(lines.includes(`Bye this round: ${board.byes[0]}`));
  const lives = lines.slice(at("Lives left") + 1);
  assert.deepEqual([...lives].sort(), FIVE.map((n) => `${n}: 2 lives`).sort());
});

test("as play goes on: an open table reads open, lives drop to one, and who is out is listed", () => {
  let t = start(event(["Ann Lee", "Bob Ray"], 2), seq(5));
  // Two players, two tables: one match on table 1, table 2 open.
  let lines = drawSheetLines(toPublic(t));
  assert.ok(lines.includes("Table 2: open"));
  const m = t.matches.find((x) => x.round === t.round && !x.winner)!;
  t = reportWinner(t, m.id, m.a, seq(9));
  lines = drawSheetLines(toPublic(t));
  const loser = t.players.find((p) => p.id === m.b)!.name;
  assert.ok(lines.some((l) => l === `${loser}: 1 life`), lines.join("\n"));
  const winnerName = t.players.find((p) => p.id === m.a)!.name;
  if (t.round === m.round) assert.ok(lines.includes(`${winnerName} beat ${loser}`), lines.join("\n"));
  // Play the loser out.
  for (let guard = 0; guard < 10 && t.status === "running"; guard++) {
    const next = t.matches.find((x) => x.round === t.round && !x.winner);
    if (!next) break;
    const winner = next.a === m.a || next.b === m.a ? m.a : next.a;
    t = reportWinner(t, next.id, winner, seq(guard + 11));
  }
  const text = drawSheetText(t);
  assert.ok(t.status === "done", "two players: one is out and the event finishes");
  assert.match(text, new RegExp(`Final places\\n1\\. ${t.players.find((p) => p.id === m.a)!.name}\\n2\\. ${loser}`));
});

test("a match played this round is listed with its winner while the round goes on", () => {
  let t = start(event(FIVE, 2), seq(3));
  const m = t.matches.find((x) => x.round === t.round && x.table === 1)!;
  t = reportWinner(t, m.id, m.b, seq(4));
  assert.equal(t.round, 1, "the round is still going");
  const lines = drawSheetLines(toPublic(t));
  const name = (id: string) => t.players.find((p) => p.id === id)!.name;
  const at = lines.indexOf("Played this round");
  assert.ok(at > 0);
  assert.equal(lines[at + 1], `${name(m.b)} beat ${name(m.a)}`);
  assert.ok(lines.includes(`${name(m.a)}: 1 life`));
});

test("finished: the winner and runner-up, the note and the final places", () => {
  let t = start(event(FIVE, 2), seq(3));
  const [w, r] = t.players;
  t = finishWith(t, w.id, r.id, "Great night, thanks all", Date.parse("2026-12-27T04:00:00Z"));
  const lines = drawSheetLines(toPublic(t));
  assert.equal(lines[1], "Sat, Dec 26, 2026 · Final · 5 played");
  assert.ok(lines.includes(`Winner: ${w.name}`));
  assert.ok(lines.includes(`Runner-up: ${r.name}`));
  assert.ok(lines.includes("Director's note: Great night, thanks all"));
  const places = lines.slice(lines.indexOf("Final places") + 1);
  assert.equal(places[0], `1. ${w.name}`);
  assert.equal(places[1], `2. ${r.name}`);
  assert.equal(places.length, 5);
});

test("stopped early: the shared first place; called off: just that and the reason", () => {
  const stopped = endEarly(start(event(FIVE, 2), seq(3)), "Hall closing", Date.parse("2026-12-27T05:00:00Z"));
  const lines = drawSheetLines(toPublic(stopped));
  assert.match(lines[1], /Ended early/);
  assert.ok(lines.some((l) => l.startsWith("Shared first place: ")));
  assert.ok(!lines.some((l) => l.startsWith("Winner:")));
  assert.ok(lines.includes("Director's note: Hall closing"));

  const off = cancelTournament(event(FIVE), "Snow storm", Date.parse("2026-12-26T20:00:00Z"));
  assert.deepEqual(drawSheetText(off).trimEnd().split("\n"), ["Friday 9-Ball Lives", "Sat, Dec 26, 2026 · Cancelled · Called off", "", "This event was called off.", "Director's note: Snow storm"]);
});

test("never anything private: no money, who paid, rating, sign-up id, seed or id, in any stage", () => {
  let t = event(FIVE, 2);
  t = { ...t, players: t.players.map((p, i) => ({ ...p, rating: 555 + i, paidAmount: 30 })) };
  const stages = [t, start(t, seq(3)), cancelTournament(t, "x", 1)];
  const started = start(t, seq(3));
  stages.push(finishWith(started, started.players[0].id, started.players[1].id, "", 2));
  for (const s of stages) {
    const text = drawSheetText(s);
    for (const hidden of [s.seed, s.id, "reg-", "555", "556", "$", "30", "paid", "Paid", "rating", "fee"]) {
      assert.ok(!text.includes(hidden), `${s.status}: ${hidden} in ${JSON.stringify(text)}`);
    }
  }
});

test("the day reads as a date; anything else stays as typed; the title names the event", () => {
  assert.equal(sheetDay("2026-12-26"), "Sat, Dec 26, 2026");
  assert.equal(sheetDay("2027-01-01"), "Fri, Jan 1, 2027");
  assert.equal(sheetDay("Boxing Day"), "Boxing Day");
  assert.equal(sheetDay("2026-13-45"), "2026-13-45");
  const noDay = createTournament({ name: "Lives" }, seq());
  assert.equal(drawSheetLines(toPublic(noDay))[1], "Sign-up · 0 signed up");
  assert.equal(drawSheetTitle({ name: "Friday 9-Ball Lives" }), "Friday 9-Ball Lives: draw sheet");
  assert.equal(drawSheetTitle({ name: "" }), "Event: draw sheet");
});
