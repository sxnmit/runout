// DMS6 test-first (apps/mobile/tests/dms6-contract.md): the results files are made by one rule,
// in @runout/domain/director/results-export, moved from apps/events/components/results-export.ts.
// The web imports it from here and keeps no copy, so the phone and the web make the same files.
// The web's own tests (apps/events/tests/results-export.test.ts) move here with it or keep
// passing through the web file's re-export; these pin the move and the parts the phone relies on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addPlayer, cancelTournament, createTournament, currentMatches, endEarly, reportWinner, start, type Tournament } from "../src/engine.ts";
import {
  GAMES_HEADER,
  STANDINGS_HEADER,
  csvCell,
  csvFile,
  exportFileName,
  fargoIdsFrom,
  gameRows,
  standingRows,
  summaryText,
} from "../src/director/results-export.ts";

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function night(names: string[], seed = 3): Tournament {
  const rng = rngFrom(seed);
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-18", tables: 2 }, rng);
  for (const name of names) t = addPlayer(t, { name, rating: 500 }, rng);
  return t;
}

function playOne(t: Tournament, seed: number): Tournament {
  const m = currentMatches(t).find((x) => !x.winner && x.table != null);
  if (!m) throw new Error("no match on a table");
  return reportWinner(t, m.id, m.a, rngFrom(seed));
}

test("DMS6: csvCell escapes formula starts and quotes RFC 4180 cells, as the web", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(7), "7");
  assert.equal(csvCell(Number.NaN), "");
  assert.equal(csvCell("Ann"), "Ann");
  assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-Bo"), "'-Bo");
  assert.equal(csvCell("@Cy"), "'@Cy");
  assert.equal(csvCell("\tDi"), "'\tDi");
  assert.equal(csvCell("Smith, Ann"), '"Smith, Ann"');
  assert.equal(csvCell('Ann "Ace"'), '"Ann ""Ace"""');
  assert.equal(csvCell("=A,B"), `"'=A,B"`);
});

test("DMS6: csvFile has a byte order mark, CRLF between rows and at the end", () => {
  assert.equal(csvFile([["a", 1], ["b", null]]), "\uFEFFa,1\r\nb,\r\n");
});

test("DMS6: the headers are the web's", () => {
  assert.deepEqual(GAMES_HEADER, ["Date", "Round", "Table", "Player A", "Player B", "Winner", "Player A Fargo ID", "Player B Fargo ID"]);
  assert.deepEqual(STANDINGS_HEADER, ["Place", "Name", "Lives left", "Rating"]);
});

test("DMS6: games rows list played matches only, with the date and the Fargo IDs given on sign-up", () => {
  let t = start(night(["Ann", "Bo", "Cy", "Di"]), rngFrom(5));
  t = playOne(playOne(t, 7), 8);
  const rows = gameRows(t, new Map());
  assert.deepEqual(rows[0], GAMES_HEADER);
  assert.equal(rows.length, 3, "two results, two rows");
  for (const row of rows.slice(1)) {
    assert.equal(row[0], "2026-12-18");
    assert.equal(row[6], "");
    assert.equal(row[7], "");
  }
  assert.deepEqual(standingRows(t)[0], STANDINGS_HEADER);
  assert.equal(standingRows(t).length, 5);
});

test("DMS6: fargoIdsFrom keeps only the trimmed Fargo ID by registration", () => {
  const ids = fargoIdsFrom([
    { id: "r1", fargoId: " 1234 " },
    { id: "r2", fargoId: null },
    { id: "r3", fargoId: "  " },
  ]);
  assert.deepEqual([...ids.entries()], [["r1", "1234"]]);
});

test("DMS6: summaryText says not started, running, ended early and cancelled in the web's words", () => {
  const setup = night(["Ann", "Bo", "Cy"]);
  assert.equal(summaryText(setup), "Friday 9-Ball Lives, Dec 18: 3 players, not started yet.");
  const running = start(setup, rngFrom(5));
  assert.equal(summaryText(running), "Friday 9-Ball Lives, Dec 18: round 1 under way, 3 of 3 players still in.");
  assert.match(summaryText(endEarly(running, "")), /^Friday 9-Ball Lives, Dec 18: play stopped early, prize split between Ann, Bo and Cy, 3 players\.$/);
  assert.equal(summaryText(cancelTournament(running, "Snow")), "Friday 9-Ball Lives, Dec 18: cancelled, 3 players.");
});

test("DMS6: exportFileName is safe on every system", () => {
  assert.equal(exportFileName({ name: "Friday 9-Ball Lives", date: "2026-12-18" }, "games"), "friday-9-ball-lives-2026-12-18-games.csv");
  assert.equal(exportFileName({ name: "Café Noël / 8-ball", date: "" }, "standings"), "cafe-noel-8-ball-standings.csv");
  assert.equal(exportFileName({ name: "!!!", date: "2026-12-18" }, "games"), "runout-2026-12-18-games.csv");
});

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("DMS6: apps/events/components/results-export.ts takes the rules from @runout/domain/director/results-export and keeps no copy", () => {
  const text = readFileSync(join(root, "apps", "events", "components", "results-export.ts"), "utf8");
  assert.match(text, /from "@runout\/domain\/director\/results-export"/);
  assert.equal(/function (csvCell|csvFile|gameRows|standingRows|summaryText|exportFileName|fargoIdsFrom)\b/.test(text), false, "the web keeps no copy of the rule");
});

test("DMS6: @runout/domain exports ./director/results-export", () => {
  const pkg = JSON.parse(readFileSync(join(root, "packages", "domain", "package.json"), "utf8")) as { exports: Record<string, string> };
  assert.equal(pkg.exports["./director/results-export"], "./src/director/results-export.ts");
});
