import test from "node:test";
import assert from "node:assert/strict";
import { boardGrid, deckGrid, livesBoard, slotGrid } from "../src/board.ts";
import { addPlayer, cancelTournament, createTournament, endEarly, updateSettings, currentDraw, matchesOnTables, playerById, reportWinner, start, toPublic, type Tournament } from "../src/engine.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function field(players: number, tables: number): Tournament {
  const rng = rngFrom(players * 31 + tables);
  let t = createTournament({ name: "Thursday Lives", tables }, rng);
  for (let i = 0; i < players; i++) t = addPlayer(t, { name: `P${i + 1}`, rating: 400 + i * 30, paid: i % 2 === 0 }, rng);
  return t;
}

const names = (t: Tournament, ids: string[]) => ids.map((id) => playerById(t, id)?.name);

test("a lower table limit retires occupied tables only when their racks finish", () => {
  const rng = rngFrom(12);
  const full = start(field(8, 3), rng);
  const reduced = updateSettings(full, { tables: 1 });
  const [one, two, three, next] = reduced.matches;
  const board = (t: Tournament) => livesBoard(toPublic(t));
  const slots = (t: Tournament) => board(t).tables.map(({ number, match }) => [number, match?.id]);
  assert.deepEqual(reduced.matches, full.matches);
  assert.deepEqual(slots(reduced), [[1, one.id], [2, two.id], [3, three.id]]);
  const sparse = reportWinner(reduced, two.id, two.a, rng);
  assert.deepEqual(slots(sparse), [[1, one.id], [3, three.id]]);
  assert.deepEqual(board(sparse).next.map((m) => m.id), [next.id]);
  assert.deepEqual(slots(cancelTournament(sparse, "")), []);
  assert.deepEqual(slots(endEarly(sparse, "")), []);
  assert.deepEqual(slots(updateSettings(sparse, { tables: 3 })), [[1, one.id], [2, next.id], [3, three.id]]);
  const finished = reportWinner(sparse, three.id, three.a, rng);
  assert.deepEqual(slots(finished), [[1, one.id]]);
  assert.deepEqual(slots(reportWinner(finished, one.id, one.a, rng)), [[1, next.id]]);
});

test("before the start the board has no tables, only who is signed up", () => {
  const board = livesBoard(toPublic(field(5, 2)));
  assert.equal(board.stage, "setup");
  assert.equal(board.title, "Sign-up");
  assert.equal(board.summary, "5 signed up");
  assert.deepEqual(board.tables, []);
  assert.deepEqual(board.next, []);
  assert.deepEqual(board.entrants, ["P1", "P2", "P3", "P4", "P5"]);
  assert.equal(board.winner, null);
});

test("the board puts each match on its table and lists the next calls in order", () => {
  const rng = rngFrom(9);
  let t = start(field(9, 2), rng);
  // Nine players: four matches, two on tables, two waiting, one bye.
  const [first, second, third, fourth] = t.matches;
  let board = livesBoard(toPublic(t));
  assert.equal(board.title, "Round 1");
  assert.equal(board.summary, "9 of 9 left");
  assert.deepEqual(board.tables.map((x) => x.number), [1, 2]);
  assert.deepEqual(board.tables.map((x) => x.match?.sides.map((s) => s.name)), [names(t, [first.a, first.b]), names(t, [second.a, second.b])]);
  assert.deepEqual(board.next.map((m) => m.sides.map((s) => s.name)), [names(t, [third.a, third.b]), names(t, [fourth.a, fourth.b])]);
  assert.deepEqual(board.byes, names(t, [currentDraw(t)?.bye ?? ""]));
  for (const side of board.tables.flatMap((x) => x.match?.sides ?? [])) {
    assert.equal(side.lives, t.players.find((p) => p.name === side.name)?.lives);
  }

  // Table 2 finishes: the first call takes it, and the second call moves up.
  t = reportWinner(t, second.id, second.a, rng);
  board = livesBoard(toPublic(t));
  assert.deepEqual(board.tables[0].match?.sides.map((s) => s.name), names(t, [first.a, first.b]));
  assert.deepEqual(board.tables[1].match?.sides.map((s) => s.name), names(t, [third.a, third.b]));
  assert.deepEqual(board.next.map((m) => m.sides.map((s) => s.name)), [names(t, [fourth.a, fourth.b])]);
  const called = board.tables.flatMap((x) => x.match?.sides ?? []).concat(board.next.flatMap((m) => m.sides));
  assert.ok(!called.some((s) => s.name === playerById(t, second.a)?.name), "a player who has played this round is not called again");
});

test("a table with no match is shown as open, not left out", () => {
  const t = start(field(4, 5), rngFrom(3));
  const board = livesBoard(toPublic(t));
  assert.deepEqual(board.tables.map((x) => x.number), [1, 2, 3, 4, 5]);
  assert.deepEqual(board.tables.map((x) => x.match !== null), [true, true, false, false, false]);
  assert.deepEqual(board.next, []);
  assert.deepEqual(board.byes, []);
});

test("a finished tournament shows the winner and runner-up, and no tables", () => {
  const rng = rngFrom(21);
  let t = start(field(6, 2), rng);
  while (t.status === "running") {
    const m = matchesOnTables(t)[0];
    t = reportWinner(t, m.id, m.a, rng);
  }
  const board = livesBoard(toPublic(t));
  const last = t.matches[t.matches.length - 1];
  assert.equal(board.stage, "done");
  assert.equal(board.title, "Final");
  assert.equal(board.summary, "6 played");
  assert.equal(board.winner, playerById(t, last.a)?.name);
  assert.equal(board.runnerUp, playerById(t, last.b)?.name);
  assert.deepEqual(board.tables, []);
  assert.deepEqual(board.next, []);
});

test("the board carries nothing private", () => {
  const t = start(field(9, 2), rngFrom(9));
  const text = JSON.stringify(livesBoard(toPublic(t)));
  for (const secret of [t.seed, "seed", "paid", "rating", "houseFee", "firstPct", "430"]) {
    assert.ok(!text.includes(secret), `board leaks ${secret}`);
  }
});

test("the grid of tables tightens as the room gets bigger", () => {
  assert.deepEqual(boardGrid(1), { columns: 1, rows: 1 });
  assert.deepEqual(boardGrid(2), { columns: 1, rows: 2 });
  assert.deepEqual(boardGrid(6), { columns: 2, rows: 3 });
  assert.deepEqual(boardGrid(12), { columns: 2, rows: 6 });
  assert.deepEqual(boardGrid(20), { columns: 3, rows: 7 });
  assert.deepEqual(boardGrid(24), { columns: 3, rows: 8 });
  let before = boardGrid(1);
  for (let n = 1; n <= 60; n++) {
    const { columns, rows } = boardGrid(n);
    assert.ok(columns * rows >= n, `${n} tables do not fit`);
    assert.ok(columns * (rows - 1) < n, `${n} tables leave an empty row`);
    assert.ok(columns >= before.columns, `${n} tables use fewer columns than ${n - 1}`);
    before = { columns, rows };
  }
});

test("a draw on the big screen fits every card and every slot on one screen", () => {
  // A bar night: 9 cards in three rows, then a bye and four matches in two columns.
  assert.deepEqual(deckGrid(9), { columns: 3, rows: 3 });
  assert.deepEqual(slotGrid(5), { columns: 2, rows: 3 });
  // A full hall: 60 cards, then 30 matches.
  assert.deepEqual(deckGrid(60), { columns: 8, rows: 8 });
  assert.deepEqual(slotGrid(30), { columns: 4, rows: 8 });
  for (let n = 1; n <= 128; n++) {
    for (const grid of [deckGrid(n), slotGrid(n)]) assert.ok(grid.columns * grid.rows >= n, `${n} do not fit`);
  }
});
