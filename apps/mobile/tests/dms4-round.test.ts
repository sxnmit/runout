// DMS4 test-first (tests/dms4-contract.md): the Round tab's view and engine steps
// (components/director/round/round-view.ts). Acceptance 1 (same draw as the web), 2 (a result
// frees the table for the next waiting match), 7 (12 tables on a 375 pt phone).
import test from "node:test";
import assert from "node:assert/strict";
import { cancelTournament, updateSettings, currentDraw, matchesOnTables, matchesWaiting, reportWinner, standings, start, type Tournament } from "@runout/domain/engine";
import {
  confirmWinnerLabel,
  GRID_GAP,
  GRID_PADDING,
  MIN_CELL_WIDTH,
  MIN_TAP,
  roundView,
  startQuestion,
  startStep,
  tableGrid,
  winnerStep,
} from "../components/director/round/round-view.ts";
import { drawsOf, event, held, nameOf, onTable, pairingsOf, phone, serverCopy } from "./dms4-fixtures.ts";

const side = (t: Tournament, id: string) => {
  const p = t.players.find((x) => x.id === id);
  assert.ok(p, id);
  return { id: p.id, name: p.name, lives: p.lives };
};
const row = (t: Tournament, m: { id: string; a: string; b: string }) => ({ id: m.id, a: side(t, m.a), b: side(t, m.b) });

test("an occupied table over the new limit can be scored, then disappears until Undo", async () => {
  const t = updateSettings(start(event(8, 3)), { tables: 1 });
  const two = onTable(t, 2);
  const three = onTable(t, 3);
  const p = await phone(reportWinner(t, two.id, two.a));
  const grid = () => roundView(held(p)).tables.map((cell) => cell.table);
  assert.deepEqual(grid(), [1, 3]);
  assert.equal(roundView(held(p)).tables[1].match?.id, three.id);
  assert.deepEqual(await p.event.apply(winnerStep(three.id, three.a)), { ok: true });
  assert.deepEqual(grid(), [1]);
  assert.equal(roundView(held(p)).waiting.length, 1);
  assert.ok(await p.event.undo());
  assert.deepEqual(grid(), [1, 3]);
});

test("A1: Start on the phone makes the same draw the web makes for the same event (shared engine, one fixture)", async () => {
  for (const [count, tables] of [
    [2, 1],
    [6, 2],
    [7, 2],
    [12, 4],
    [24, 12],
  ] as const) {
    const t = event(count, tables);
    // The web director's Start is apply((x) => start(x)).
    const web = start(t);
    const p = await phone(t);
    assert.deepEqual(await p.event.apply(startStep), { ok: true });
    const mine = held(p);
    assert.deepEqual(drawsOf(mine), drawsOf(web), `${count} players`);
    assert.deepEqual(pairingsOf(mine), pairingsOf(web), `${count} players: same pairs on the same tables`);
    assert.equal(mine.status, "running");
    // What reached the server is that same draw.
    assert.deepEqual(drawsOf(serverCopy(p.fake, p.id)), drawsOf(web));
  }
});

test("A1: startStep is the engine's start, refusals and all", async () => {
  const t = event(6, 2);
  assert.deepEqual(drawsOf(startStep(t)), drawsOf(start(t)));
  assert.throws(() => startStep(event(1, 1)), { message: "Need at least 2 players" });
  assert.throws(() => startStep(start(t)), { message: "Already started" });
  const p = await phone(event(1, 1));
  assert.deepEqual(await p.event.apply(startStep), { ok: false, message: "Need at least 2 players" });
  assert.equal(p.fake.saves().length, 0, "a refused Start sends nothing");
});

test("Start asks first, naming how many players start", () => {
  assert.match(startQuestion(event(6, 2)), /Start with 6 players/);
});

test("setup: no tables in play, nothing to report, no draw yet", () => {
  const v = roundView(event(4, 3));
  assert.equal(v.phase, "setup");
  assert.equal(v.round, 0);
  assert.equal(v.canReport, false);
  assert.deepEqual(v.tables, [
    { table: 1, match: null },
    { table: 2, match: null },
    { table: 3, match: null },
  ]);
  assert.deepEqual(v.waiting, []);
  assert.equal(v.waitingNote, null);
  assert.equal(v.draw, null);
  assert.equal(v.bye, null);
});

test("running: each table shows the engine's match on it, the rest wait in call order, the bye is named", () => {
  const t = start(event(7, 2));
  const v = roundView(t);
  assert.equal(v.phase, "running");
  assert.equal(v.round, 1);
  assert.equal(v.canReport, true);
  const playing = matchesOnTables(t);
  assert.deepEqual(
    v.tables,
    [1, 2].map((table) => {
      const m = playing.find((x) => x.table === table);
      return { table, match: m ? row(t, m) : null };
    }),
  );
  assert.equal(v.tables.filter((c) => c.match).length, 2);
  assert.deepEqual(
    v.waiting,
    matchesWaiting(t).map((m) => row(t, m)),
  );
  assert.equal(v.waiting.length, 1);
  assert.equal(v.waitingNote, null);
  assert.equal(v.bye, nameOf(t, currentDraw(t)?.bye ?? null));
  assert.ok(v.bye);
});

test("the round draw record lists the pairs in the order drawn, then the bye, by name", () => {
  const t = start(event(7, 2));
  const d = currentDraw(t);
  assert.ok(d);
  const v = roundView(t);
  assert.deepEqual(v.draw, {
    round: 1,
    pairs: [0, 2, 4].map((i) => [nameOf(t, d.order[i]), nameOf(t, d.order[i + 1])]),
    bye: nameOf(t, d.bye),
  });
});

test("with everyone called, the waiting list says so in the web's words", () => {
  const v = roundView(start(event(4, 2)));
  assert.deepEqual(v.waiting, []);
  assert.equal(v.waitingNote, "Everyone in round 1 has been called. Round 2 is drawn when these matches finish.");
});

test("A2: entering a winner frees the table and the next waiting match takes it", async () => {
  const p = await phone(start(event(6, 2)));
  const before = held(p);
  const m1 = onTable(before, 1);
  const next = matchesWaiting(before)[0];
  assert.ok(next, "one match waits");
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.a)), { ok: true });
  const after = held(p);
  const v = roundView(after);
  assert.equal(v.tables[0].match?.id, next.id, "the waiting match is called to table 1");
  assert.deepEqual(v.waiting, []);
  assert.deepEqual(v.played, [{ id: m1.id, winner: nameOf(after, m1.a), loser: nameOf(after, m1.b) }]);
  assert.equal(side(after, m1.b).lives, side(before, m1.b).lives - 1, "the loser lost one life");
  // The same result the web's apply((x) => reportWinner(x, m, w)) gives.
  const web = reportWinner(before, m1.id, m1.a);
  assert.deepEqual(pairingsOf(after), pairingsOf(web));
  assert.deepEqual(
    after.players.map((x) => [x.id, x.lives, x.out]),
    web.players.map((x) => [x.id, x.lives, x.out]),
  );
});

test("A2: the result is on the server at once, so the live view and a second phone see it within one poll", async () => {
  const p = await phone(start(event(6, 2)));
  // A second director phone with the same link, open before the result.
  const other = await phone(held(p), { fake: p.fake, key: p.key });
  const m1 = onTable(held(p), 1);
  await p.event.apply(winnerStep(m1.id, m1.b));
  assert.equal(p.sync.state(p.id).status, "saved");
  assert.equal(p.fake.writes.length, 1, "one save");
  const onServer = serverCopy(p.fake, p.id);
  assert.equal(onServer.matches.find((m) => m.id === m1.id)?.winner, m1.b);
  assert.equal(roundView(onServer).tables[0].match?.id, roundView(held(p)).tables[0].match?.id, "the live view reads the same tables");
  assert.equal(roundView(held(other)).played.length, 0, "the other phone hasn't polled yet");
  const pollsBefore = p.fake.calls.filter((c) => c.kind === "rev").length;
  await other.event.refresh();
  assert.equal(p.fake.calls.filter((c) => c.kind === "rev").length, pollsBefore + 1, "one poll");
  assert.deepEqual(roundView(held(other)).tables, roundView(held(p)).tables);
});

test("winnerStep is the engine's reportWinner, with its words for a wrong tap", async () => {
  const t = start(event(6, 2));
  const m1 = onTable(t, 1);
  const waiting = matchesWaiting(t)[0];
  assert.deepEqual(pairingsOf(winnerStep(m1.id, m1.a)(t)), pairingsOf(reportWinner(t, m1.id, m1.a)));
  const done = reportWinner(t, m1.id, m1.a);
  assert.throws(() => winnerStep(m1.id, m1.a)(done), { message: "Match already reported" });
  assert.throws(() => winnerStep(waiting.id, waiting.a)(t), { message: "Match has not been called to a table yet" });
  assert.throws(() => winnerStep(m1.id, waiting.a)(t), { message: "Winner is not in this match" });
  const p = await phone(done);
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.b)), { ok: false, message: "Match already reported" });
  assert.equal(p.fake.saves().length, 0);
});

test("the confirm button names the winner, as the web's", () => {
  const t = start(event(6, 2));
  const m1 = onTable(t, 1);
  assert.equal(confirmWinnerLabel(t, m1.a), `Confirm ${nameOf(t, m1.a)} wins`);
});

test("standings follow the engine's order and places", () => {
  let t = start(event(6, 2));
  const m1 = onTable(t, 1);
  t = reportWinner(t, m1.id, m1.a);
  assert.deepEqual(
    roundView(t).standings,
    standings(t).map(({ player, place }) => ({ id: player.id, name: player.name, lives: player.lives, place })),
  );
});

test("finished: nobody is on a table and nothing can be reported; the winner is first", async () => {
  // Rated 650: one life each, so one result ends a two-player event.
  let t = start(event(2, 1, { rating: 650 }));
  const m = onTable(t, 1);
  t = reportWinner(t, m.id, m.a);
  assert.equal(t.status, "done");
  const v = roundView(t);
  assert.equal(v.phase, "done");
  assert.equal(v.canReport, false);
  assert.deepEqual(v.tables, [{ table: 1, match: null }]);
  assert.deepEqual(v.waiting, []);
  assert.equal(v.waitingNote, null);
  assert.deepEqual(v.standings[0], { id: m.a, name: nameOf(t, m.a), lives: 1, place: 1 });
  const p = await phone(t);
  assert.deepEqual(await p.event.apply(winnerStep(m.id, m.b)), { ok: false, message: "This tournament is finished" });
});

test("cancelled while running: the tab is read-only and a result is refused with the engine's words", async () => {
  const t = cancelTournament(start(event(6, 2)), "Power cut");
  const v = roundView(t);
  assert.equal(v.phase, "cancelled");
  assert.equal(v.canReport, false);
  assert.ok(v.tables.every((c) => c.match === null), "nobody is shown on a table once play stopped");
  assert.deepEqual(v.waiting, []);
  const p = await phone(t);
  const m1 = t.matches.find((m) => m.table === 1 && !m.winner);
  assert.ok(m1);
  assert.deepEqual(await p.event.apply(winnerStep(m1.id, m1.a)), { ok: false, message: "This event is cancelled. Reopen it first." });
});

test("A7: 12 tables: every table has a cell, filled from the engine", () => {
  const t = start(event(24, 12));
  const v = roundView(t);
  assert.deepEqual(
    v.tables.map((c) => c.table),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  assert.ok(v.tables.every((c) => c.match !== null));
});

test("A7: the grid fits a 375 pt phone with 12 tables, cells wide enough for two names", () => {
  assert.ok(MIN_TAP >= 44);
  for (const width of [320, 375, 430, 768]) {
    const g = tableGrid(width, 12);
    const used = g.columns * g.cellWidth + (g.columns - 1) * GRID_GAP + 2 * GRID_PADDING;
    assert.ok(g.columns >= 1, `${width}`);
    assert.ok(used <= width + 0.001, `${width}: fits (${used})`);
    assert.equal(g.rows, Math.ceil(12 / g.columns), `${width}`);
    if (width >= 2 * MIN_CELL_WIDTH + GRID_GAP + 2 * GRID_PADDING) assert.ok(g.cellWidth >= MIN_CELL_WIDTH, `${width}: ${g.cellWidth}`);
    // As many columns as fit, so a long list of tables needs the least scrolling.
    const more = (g.columns + 1) * MIN_CELL_WIDTH + g.columns * GRID_GAP + 2 * GRID_PADDING;
    assert.ok(more > width, `${width}: ${g.columns + 1} columns would not fit`);
  }
  const phone375 = tableGrid(375, 12);
  assert.equal(phone375.columns, 2);
  assert.equal(phone375.rows, 6);
  assert.equal(tableGrid(375, 1).rows, 1);
});
