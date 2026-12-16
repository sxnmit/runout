import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The TV board (/live/[id]/board) sizes its type from the screen, so a tile's width in em
// is fixed by the CSS, not by the TV. This reads the sizes from the stylesheets and works
// out how much of a tile, and of a next call, is left for a player's name once the table
// number and the lives (balls plus the number beside them) have their room. A normal name
// up to about 18 letters must fit on one line, so the ellipsis is only for longer names.
//
// Widths are Space Grotesk Bold advances with the board's -0.02em letter spacing, measured
// from the font file the app ships (@fontsource-variable/space-grotesk, wght 700).
const WIDEST_18_LETTER_NAME = 9.6; // "Samantha Patterson"; "Alexander Morrison" is 9.1
const THIRTEEN_LETTER_NAME = 6.4; // "Alex Morrison"
const DIGIT = 0.61;

const css = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const globals = css("../app/globals.css");
const board = css("../app/makeover/board.css");

/** The value of a property in the first rule with exactly this selector. */
function prop(css: string, selector: string, name: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rule = new RegExp(`(?:^|[}{])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(rule, `no rule for ${selector}`);
  const decl = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+);`).exec(rule[1]);
  assert.ok(decl, `${selector} has no ${name}`);
  return decl[1].trim();
}

/** A plain em length, like "0.4em". */
function em(value: string): number {
  const m = /^([\d.]+)em$/.exec(value);
  assert.ok(m, `not a plain em length: ${value}`);
  return Number(m[1]);
}

function number(source: string, pattern: RegExp): number {
  const m = pattern.exec(source);
  assert.ok(m, `no match for ${pattern}`);
  return Number(m[1]);
}

const tileDivisor = number(prop(globals, ".board-tables", "font-size"), /var\(--cols\)\s*\/\s*([\d.]+)\)/);
const callDivisor = number(prop(globals, ".board-next", "font-size"), /var\(--rail\)\s*\/\s*([\d.]+)\)/);
const rails = {
  dense: number(prop(globals, ".board-body", "--rail"), /^([\d.]+)vw$/),
  even: number(prop(globals, '.board-body[data-density="even"]', "--rail"), /^([\d.]+)vw$/),
  roomy: number(prop(globals, '.board-body[data-density="roomy"]', "--rail"), /^([\d.]+)vw$/),
};
const numberFont = em(prop(globals, ".board-number", "font-size"));
const numberColumn = em(prop(globals, ".board-number", "width")) * numberFont;
// In a full hall (3 or more columns) the word "Table" is hidden and the column is narrower.
const denseNumberColumn = em(prop(board, '.board .board-body[data-density="dense"] .board-number', "width")) * numberFont;
const tileGap = em(prop(board, ".board .board-table", "gap"));
const sidesPadding = em(prop(board, ".board .board-table .board-sides", "padding-right"));
const sideGap = em(prop(board, ".board .board-side", "gap"));
const callPadding = em(prop(globals, ".board-next li", "padding").split(/\s+/)[1]);

/** The balls, the gap and the number beside them, for one side. */
function livesWidth(lives: number): number {
  const ball = em(prop(board, ".board .board-lives .ball", "width"));
  const ballGap = em(prop(board, ".board .board-lives .balls", "gap"));
  const gap = em(prop(board, ".board .board-lives", "gap"));
  const count = em(prop(board, ".board .board-lives-count", "font-size"));
  return lives * ball + (lives - 1) * ballGap + gap + count * DIGIT;
}

// The screen in vw, from the .board, .board-body and .board-tables rules: 2.6vw padding each
// side, a 2.6vw gap before the rail, 1vw between columns of tiles. A card border is 1px a
// side, counted as 0.05em.
const BORDERS = 0.05;

/** A tile's width in its own em, when the width sets the type (few tables). */
function tileEm(columns: number, rail: number): number {
  const tablesColumn = 100 - 2 * 2.6 - 2.6 - rail;
  const fontSize = (92.2 - rail) / columns / tileDivisor;
  return (tablesColumn - (columns - 1) * 1) / columns / fontSize;
}

function tileNameRoom(columns: number, rail: number, lives: number): number {
  const number = columns >= 3 ? denseNumberColumn : numberColumn;
  return tileEm(columns, rail) - number - tileGap - sidesPadding - sideGap - livesWidth(lives) - BORDERS;
}

function callNameRoom(lives: number): number {
  // A call is as wide as the rail, and the rail sets the type: rail / callDivisor.
  return callDivisor - 2 * callPadding - BORDERS - sideGap - livesWidth(lives);
}

test("the type formulas match the stylesheet's own numbers", () => {
  // The two checks below are only as good as these reads; a selector change should fail here.
  assert.ok(tileDivisor > 0 && callDivisor > 0);
  assert.equal(numberColumn, 1.6 * 1.5);
  // Two digits of the table number still fit the narrower column: "24" is 1.01em wide.
  assert.ok(denseNumberColumn >= 2 * DIGIT * numberFont, `dense number column ${denseNumberColumn}em`);
  assert.ok(rails.dense < rails.even && rails.even < rails.roomy);
});

test("an 18-letter name fits on a table tile beside up to 4 lives, in every grid", () => {
  for (const [columns, rail] of [
    [1, rails.roomy],
    [2, rails.even],
    [3, rails.dense],
    [4, rails.dense],
  ]) {
    for (let lives = 1; lives <= 4; lives++) {
      const room = tileNameRoom(columns, rail, lives);
      assert.ok(room >= WIDEST_18_LETTER_NAME, `${columns} columns, ${lives} lives: ${room.toFixed(2)}em for the name`);
    }
    const six = tileNameRoom(columns, rail, 6);
    assert.ok(six >= THIRTEEN_LETTER_NAME, `${columns} columns, 6 lives: ${six.toFixed(2)}em for the name`);
  }
});

test("an 18-letter name fits in an Up next call beside up to 4 lives", () => {
  for (let lives = 1; lives <= 4; lives++) {
    const room = callNameRoom(lives);
    assert.ok(room >= WIDEST_18_LETTER_NAME, `${lives} lives: ${room.toFixed(2)}em for the name`);
  }
  assert.ok(callNameRoom(6) >= THIRTEEN_LETTER_NAME);
});

test("the name takes the free width and gives way only as a last resort", () => {
  assert.equal(prop(board, ".board .board-side .name", "flex"), "1 1 auto");
  assert.equal(prop(board, ".board .board-side .name", "min-width"), "0");
  assert.equal(prop(board, ".board .board-lives", "flex-shrink"), "0");
  assert.equal(prop(globals, ".board .name", "text-overflow"), "ellipsis");
});
