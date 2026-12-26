// The draw sheet on the phone's director share screen: what goes to the share sheet (the event's
// title and the domain's sheet from the copy at the tap, no link), what the card says after each
// outcome, and that the screen and card are wired to these modules with no package beyond the
// approved ones. Screens can't render in Node, so the wiring is read from the source; the sheet's
// own content is tested in packages/domain/tests/draw-sheet.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drawSheetText } from "@runout/domain/director/draw-sheet";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { DRAW_SHEET_WORDS, drawSheetContent, shareDrawSheet, sheetNote, type SheetOutcome } from "../components/director/share/draw-sheet.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");

function event(): Tournament {
  let t = createTournament({ name: "Thursday Lives", date: "2026-12-24", tables: 2, entryFee: 25 });
  for (const name of ["Ann Lee", "Bob Ray", "Cal Diaz", "Dee Fox", "Eve Gray"]) t = addPlayer(t, { name, lives: 2, paid: true, registrationId: `reg-${name}` });
  return start(t);
}

test("the share sheet gets the event's title and the whole sheet, nothing else", () => {
  const t = event();
  const content = drawSheetContent(t);
  assert.deepEqual(Object.keys(content).sort(), ["message", "title"], "no url: the sheet is text");
  assert.equal(content.title, "Thursday Lives: draw sheet");
  assert.equal(content.message, drawSheetText(t));
  for (const hidden of [t.seed, t.id, "reg-", "25", "paid"]) assert.ok(!content.message.includes(hidden), hidden);
});

test("each tap shares the copy as it is then: a result entered since shows on the next share", async () => {
  let t = event();
  const sent: { title: string; message: string }[] = [];
  const share = async (c: { title: string; message: string }): Promise<SheetOutcome> => {
    sent.push(c);
    return "shared";
  };
  assert.equal(await shareDrawSheet(t, share), null);
  const m = t.matches.find((x) => x.round === t.round && x.table === 1)!;
  t = reportWinner(t, m.id, m.a);
  assert.equal(await shareDrawSheet(t, share), null);
  assert.equal(sent.length, 2);
  assert.doesNotMatch(sent[0].message, /beat/);
  assert.match(sent[1].message, /Played this round/);
});

test("the note after each outcome: nothing when shared or closed, a line when copied, a way out when it failed or threw", async () => {
  assert.equal(sheetNote("shared"), null);
  assert.equal(sheetNote("dismissed"), null);
  assert.equal(sheetNote("copied"), DRAW_SHEET_WORDS.copied);
  assert.equal(sheetNote("failed"), DRAW_SHEET_WORDS.failed);
  assert.match(DRAW_SHEET_WORDS.failed, /See the sheet/, "the failure names the button that shows it to copy");
  assert.equal(await shareDrawSheet(event(), async () => "failed"), DRAW_SHEET_WORDS.failed);
  assert.equal(
    await shareDrawSheet(event(), async () => {
      throw new Error("no share sheet");
    }),
    DRAW_SHEET_WORDS.failed,
  );
});

test("the card says plainly that the sheet is text, and how to print it on each phone", () => {
  assert.match(DRAW_SHEET_WORDS.how, /plain text/);
  assert.match(DRAW_SHEET_WORDS.how, /iPhone, pick Print/);
  assert.match(DRAW_SHEET_WORDS.how, /Android/);
  assert.match(DRAW_SHEET_WORDS.how, /nothing private/);
});

test("the share screen shows the card with the open event's own copy", () => {
  const screen = read("app/director/[id]/share.tsx");
  assert.ok(screen.includes('import { DrawSheetCard } from "@/components/director/share/draw-sheet-card"'));
  assert.ok(screen.includes("<DrawSheetCard t={saved.t} />"));
});

test("the card goes through the tested module and the phone's own share sheet, and makes no sheet of its own", () => {
  const card = read("components/director/share/draw-sheet-card.tsx");
  assert.ok(card.length > 0);
  for (const name of ["shareDrawSheet(t, shareText)", "Share.share(", "DRAW_SHEET_WORDS.how", "drawSheetText(t)", "selectable"]) assert.ok(card.includes(name), name);
  for (const banned of ["toPublic(", "livesBoard(", "standings(", "lives`", "expo-print", "react-native-view-shot", "expo-file-system", "fetch(", ".rpc("]) {
    assert.equal(card.includes(banned), false, `the card must not use ${banned}`);
  }
});

test("no new package: printing would need expo-print and a picture would need a screenshot package, and the app has neither", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of ["expo-print", "react-native-view-shot", "react-native-html-to-pdf"]) assert.equal(name in all, false, name);
});
