// DMS4 test-first (tests/dms4-contract.md): the Round and Players tabs are wired to the tested
// modules and save only through the open event's apply. These read the source, since screens
// can't render in Node; how they look and work one-handed is the QA walk in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const ROUND = "app/director/[id]/round.tsx";
const PLAYERS = "app/director/[id]/players.tsx";

test("the Round tab reads the open event and uses the round view, Start with a question first, and a confirm before a result", () => {
  const src = read(ROUND);
  for (const name of ["useOpenDirectorEvent", "roundView(", "startStep", "startQuestion(", "startLabel(", "winnerStep(", "confirmWinnerLabel(", ".apply("]) {
    assert.ok(src.includes(name), `${ROUND} uses ${name}`);
  }
});

test("the tables grid is sized from the screen width with tableGrid and keeps 44 pt tap targets", () => {
  const src = read(ROUND);
  for (const name of ["tableGrid(", "useWindowDimensions", "MIN_TAP"]) assert.ok(src.includes(name), `${ROUND} uses ${name}`);
});

test("the Players tab uses the form checks and engine steps, with the web's spoken labels for lives", () => {
  const src = read(PLAYERS);
  for (const name of [
    "useOpenDirectorEvent",
    "addPlayerStep(",
    "cleanRating(",
    "cleanLives(",
    "livesHint(",
    "addTitle(",
    "lateNote(",
    "canAddPlayers(",
    "canRemove(",
    "livesStep(",
    "removeStep(",
    "playerRows(",
    ".apply(",
    "Add a life to",
    "Remove a life from",
  ]) {
    assert.ok(src.includes(name), `${PLAYERS} uses ${name}`);
  }
});

test("both tabs change the event only through apply: no store, sync or server of their own", () => {
  for (const file of [ROUND, PLAYERS]) {
    const src = read(file);
    for (const banned of ["store.save", "store.update", "director()", "createDirectorSync", "createDirectorServer", "saveEventOnServer", "fetch("]) {
      assert.equal(src.includes(banned), false, `${file} must not use ${banned}`);
    }
  }
});

test("paid toggles stay on the Payouts tab (DMS5): the Players tab never calls setPaid", () => {
  assert.equal(read(PLAYERS).includes("setPaid"), false);
  assert.equal(read("components/director/players/player-form.ts").includes("setPaid"), false);
});
