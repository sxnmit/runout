import test from "node:test";
import assert from "node:assert/strict";
import {
  addPlayer,
  cancelTournament,
  createTournament,
  endEarly,
  finishWith,
  standings,
  updateSettings,
  currentMatches,
  matchesOnTables,
  reportWinner,
  start,
  type Tournament,
} from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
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
} from "../components/results-export.ts";

/** The same numbers on every run. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Reads CSV the way a spreadsheet does (RFC 4180): quoted cells may hold
 * commas, doubled quotes and line breaks. Used to check the round trip.
 */
function parseCsv(text: string): string[][] {
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && body[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const registration = (id: string, name: string, fargoId: string | null): Registration => ({
  id,
  playerId: `p-${id}`,
  name,
  phone: "(416) 555-0199",
  email: `${id}@example.com`,
  fargoId,
  fargoRating: 500,
  skill: null,
  status: "confirmed",
  at: 1,
});

/** Plays every match to the end, the first player listed winning each time. */
function playOut(t0: Tournament, rng: () => number): Tournament {
  let t = t0;
  for (let guard = 0; t.status === "running" && guard < 500; guard++) {
    const m = matchesOnTables(t)[0];
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

const NAMES = ["Alex W.", "Sam R.", "=SUM(A1:A9)", "O'Brien, Jr.", 'Zoë "Ace" Núñez', "+1 Dev", "-Jo", "@Nina"];

function event(): { t: Tournament; registrations: Registration[] } {
  const rng = seeded(11);
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-18", tables: 2 }, rng);
  const registrations = [registration("r1", "Alex W.", "12410"), registration("r2", "Sam R.", null)];
  NAMES.forEach((name, i) => {
    const r = registrations.find((x) => x.name === name);
    t = addPlayer(t, { name, rating: 400 + i * 30, paid: i % 2 === 0, ...(r ? { registrationId: r.id } : {}) }, rng);
  });
  return { t: start(t, rng), registrations };
}

test("a cell a spreadsheet would run as a formula gets a quote in front", () => {
  for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
    assert.ok(csvCell(`${start}1+1`).replace(/^"/, "").startsWith("'"), JSON.stringify(start));
  }
  assert.equal(csvCell("=HYPERLINK(\"http://x\")"), '"\'=HYPERLINK(""http://x"")"');
  assert.equal(csvCell("Alex W."), "Alex W.");
  // Only the first character counts: a dash inside a name is left alone.
  assert.equal(csvCell("Mary-Jane"), "Mary-Jane");
  // Numbers are written as they are; ratings and lives are never negative.
  assert.equal(csvCell(0), "0");
  assert.equal(csvCell(530), "530");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(Number.NaN), "");
});

test("commas, quotes and line breaks are quoted the RFC 4180 way", () => {
  assert.equal(csvCell("O'Brien, Jr."), '"O\'Brien, Jr."');
  assert.equal(csvCell('Zoë "Ace"'), '"Zoë ""Ace"""');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.equal(csvCell("cr\rhere"), '"cr\rhere"');
});

test("a file starts with a byte order mark and ends every row with CRLF", () => {
  const text = csvFile([["a", "b"], [1, null]]);
  assert.equal(text, "﻿a,b\r\n1,\r\n");
});

test("every name survives a round trip, with formulas shown as text", () => {
  const rows = [NAMES, ["two\r\nlines", "plain", "Ünïcødé ✓"]];
  const back = parseCsv(csvFile(rows));
  assert.deepEqual(back[0], NAMES.map((n) => (/^[=+\-@]/.test(n) ? `'${n}` : n)));
  assert.deepEqual(back[1], ["two\r\nlines", "plain", "Ünïcødé ✓"]);
});

test("the games list has one row per reported match, in the order played, and the winner is one of the two", () => {
  const { t: started, registrations } = event();
  const t = playOut(started, seeded(3));
  assert.equal(t.status, "done");
  const rows = gameRows(t, fargoIdsFrom(registrations));
  assert.deepEqual(rows[0], GAMES_HEADER);
  const reported = t.matches.filter((m) => m.winner);
  assert.equal(rows.length - 1, reported.length);
  const name = (id: string) => t.players.find((p) => p.id === id)!.name;
  let lastRound = 0;
  rows.slice(1).forEach((row, i) => {
    const [date, round, table, a, b, winner] = row;
    assert.equal(date, "2026-12-18");
    assert.ok((round as number) >= lastRound, "rounds go up");
    lastRound = round as number;
    assert.ok(typeof table === "number" && table >= 1 && table <= t.tables);
    assert.ok(winner === a || winner === b, `row ${i + 1}: winner is one of the two`);
    // Same match as the engine's, in the engine's order within the round.
    assert.equal(a, name(reported[i].a));
    assert.equal(b, name(reported[i].b));
    assert.equal(winner, name(reported[i].winner!));
  });
});

test("a running event lists only the matches reported so far", () => {
  const { t: started } = event();
  const rng = seeded(4);
  const first = matchesOnTables(started)[0];
  const t = reportWinner(started, first.id, first.b, rng);
  const rows = gameRows(t);
  assert.equal(rows.length, 2);
  const name = (id: string) => t.players.find((p) => p.id === id)!.name;
  assert.deepEqual(rows[1].slice(1, 6), [1, first.table, name(first.a), name(first.b), name(first.b)]);
  // Matches still on a table or waiting are not in it.
  assert.ok(currentMatches(t).some((m) => !m.winner));
});

test("Fargo IDs come from the sign-up list; players added by hand have a blank one", () => {
  const { t: started, registrations } = event();
  const t = playOut(started, seeded(3));
  const ids = fargoIdsFrom(registrations);
  assert.deepEqual([...ids], [["r1", "12410"]]);
  const rows = gameRows(t, ids).slice(1);
  const fargoOf = new Map<string, string>();
  for (const [, , , a, b, , fa, fb] of rows) {
    fargoOf.set(a as string, fa as string);
    fargoOf.set(b as string, fb as string);
  }
  assert.equal(fargoOf.get("Alex W."), "12410");
  // Signed up without a Fargo ID.
  assert.equal(fargoOf.get("Sam R."), "");
  // Added by hand.
  assert.equal(fargoOf.get("@Nina"), "");
  // Without the sign-up list every ID is blank.
  for (const row of gameRows(t).slice(1)) assert.deepEqual(row.slice(6), ["", ""]);
});

test("no phone, email, payment or key is in either file", () => {
  const { t: started, registrations } = event();
  const t = playOut(started, seeded(3));
  const files = [csvFile(gameRows(t, fargoIdsFrom(registrations))), csvFile(standingRows(t)), summaryText(t)];
  for (const text of files) {
    for (const secret of ["555", "0199", "@example.com", "paid", "Paid", "$", t.seed]) {
      assert.ok(!text.includes(secret), `found ${secret}`);
    }
  }
});

test("the standings file follows the standings Runout shows", () => {
  const { t: started } = event();
  const t = playOut(started, seeded(3));
  const rows = standingRows(t);
  assert.deepEqual(rows[0], STANDINGS_HEADER);
  assert.equal(rows.length, t.players.length + 1);
  assert.deepEqual(
    rows.slice(1).map((r) => r[0]),
    t.players.map((_, i) => i + 1),
  );
  const winner = t.players.find((p) => p.lives > 0)!;
  assert.deepEqual(rows[1], [1, winner.name, winner.lives, winner.rating]);
  // Last place is the first player out, with no lives left.
  const firstOut = t.players.find((p) => p.out === 1)!;
  assert.deepEqual(rows.at(-1), [t.players.length, firstOut.name, 0, firstOut.rating]);
});

test("while running, players still in have no place yet, and an unrated player has a blank rating", () => {
  const rng = seeded(8);
  let t = createTournament({ name: "Lives", tables: 1 }, rng);
  t = addPlayer(t, { name: "Rated", rating: 600 }, rng);
  t = addPlayer(t, { name: "Unrated", rating: null, lives: 2 }, rng);
  t = start(t, rng);
  const rows = standingRows(t).slice(1);
  assert.deepEqual(rows.map((r) => r[0]), [null, null]);
  const unrated = rows.find((r) => r[1] === "Unrated")!;
  assert.equal(unrated[3], null);
  assert.ok(csvFile(standingRows(t)).includes(",Unrated,2,\r\n"));
});

test("the summary names 1st and 2nd and the field when finished, and the round while running", () => {
  const { t: started } = event();
  assert.equal(summaryText(started), "Friday 9-Ball Lives, Dec 18: round 1 under way, 8 of 8 players still in.");
  const t = playOut(started, seeded(3));
  const [first, second] = standingRows(t).slice(1);
  assert.equal(summaryText(t), `Friday 9-Ball Lives, Dec 18: 1st ${first[1]}, 2nd ${second[1]}, 8 players.`);
  assert.equal(summaryText({ ...t, date: "" }), `Friday 9-Ball Lives: 1st ${first[1]}, 2nd ${second[1]}, 8 players.`);
  const setup = createTournament({ name: "Lives", date: "2026-01-02" }, seeded(1));
  assert.equal(summaryText(addPlayer(setup, { name: "One" }, seeded(2))), "Lives, Jan 2: 1 player, not started yet.");
});

// End early (#131) leaves everyone still in sharing first place; a finish with
// a named result (#250) names the winner and runner-up; a cancelled event is
// neither running nor waiting to start.

test("after End early the summary names everyone who splits the prize, and nobody as 1st", () => {
  const { t: started } = event();
  const rng = seeded(5);
  let t = started;
  for (const m of matchesOnTables(t).slice(0, 2)) t = reportWinner(t, m.id, m.a, rng);
  t = endEarly(t, "Hall closing");
  const split = t.players.filter((p) => p.lives > 0).map((p) => p.name).sort();
  assert.ok(split.length >= 3);
  const text = summaryText(t);
  assert.doesNotMatch(text, /1st/);
  assert.match(text, /^Friday 9-Ball Lives, Dec 18: play stopped early, prize split between .+ and .+, 8 players\.$/);
  for (const name of split) assert.ok(text.includes(name), name);
});

test("after a finish with a named result the summary names the winner 1st and the runner-up 2nd", () => {
  const { t: started } = event();
  const [w, r] = started.players;
  const t = finishWith(started, w.id, r.id, "");
  assert.equal(summaryText(t), `Friday 9-Ball Lives, Dec 18: 1st ${w.name}, 2nd ${r.name}, 8 players.`);
  const solo = finishWith(updateSettings(started, { firstPct: 100 }), w.id, null, "");
  assert.equal(summaryText(solo), `Friday 9-Ball Lives, Dec 18: 1st ${w.name}, 8 players.`);
});

test("a cancelled event says cancelled, not under way or not started", () => {
  const { t: started } = event();
  assert.equal(summaryText(cancelTournament(started, "")), "Friday 9-Ball Lives, Dec 18: cancelled, 8 players.");
  const setup = addPlayer(createTournament({ name: "Lives", date: "2026-01-02" }, seeded(1)), { name: "One" }, seeded(2));
  assert.equal(summaryText(cancelTournament(setup, "No table")), "Lives, Jan 2: cancelled, 1 player.");
});

// The mechanical check for this bug class: over many events and every way one
// can end, the summary says "1st X" only when X is the sole first place in the
// standings, and names every player who shares first place.
test("check: the summary's 1st always matches the standings' first places", () => {
  let checked = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const rng = seeded(seed * 7);
    let base = event().t;
    for (const m of matchesOnTables(base).slice(0, 1 + (seed % 3))) base = reportWinner(base, m.id, rng() < 0.5 ? m.a : m.b, rng);
    const alive = base.players.filter((p) => p.lives > 0);
    const endings = [
      playOut(base, rng),
      endEarly(base, ""),
      finishWith(base, alive[seed % alive.length].id, alive[(seed + 1) % alive.length].id, ""),
      finishWith(updateSettings(base, { firstPct: 100 }), alive[0].id, null, ""),
    ];
    for (const t of endings) {
      const firsts = standings(t).filter((s) => s.place === 1).map((s) => s.player.name);
      const text = summaryText(t);
      for (const name of firsts) assert.ok(text.includes(name), `seed ${seed}: ${name} missing from ${text}`);
      if (firsts.length === 1) assert.ok(text.includes(`1st ${firsts[0]}`), text);
      else assert.doesNotMatch(text, /1st/, text);
      checked++;
    }
  }
  assert.equal(checked, 100);
});

test("file names say the event and the date", () => {
  assert.equal(exportFileName({ name: "Friday 9-Ball Lives", date: "2026-12-18" }, "games"), "friday-9-ball-lives-2026-12-18-games.csv");
  assert.equal(exportFileName({ name: "Friday 9-Ball Lives", date: "2026-12-18" }, "standings"), "friday-9-ball-lives-2026-12-18-standings.csv");
  assert.equal(exportFileName({ name: "Café Noël: 8/9 Ball!", date: "" }, "games"), "cafe-noel-8-9-ball-games.csv");
  assert.equal(exportFileName({ name: "🎱🎱", date: "2026-12-18" }, "games"), "runout-2026-12-18-games.csv");
  assert.equal(exportFileName({ name: "../../etc/passwd", date: "not a date" }, "games"), "etc-passwd-games.csv");
  const long = exportFileName({ name: "a ".repeat(80), date: "2026-12-18" }, "games");
  assert.ok(long.length <= 60 + "-2026-12-18-games.csv".length);
  assert.ok(!long.includes("--"));
});
