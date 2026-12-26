// Director QA round 1, minor findings on This event: F13 Share summary falls back to copy and a
// CSV download says it was saved, F15 a cancelled event shows one Reopen on the manage screen,
// F17 the Remove card's link button says what it does. The screens can't render in Node, so the
// tsx checks read the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { downloadedLine, SHARE_FAILED, shareExport, SUMMARY_COPIED, type ExportFile, type FileSharer, type ShareAnswer } from "../components/director/export/export-view.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const sharer = (answer: ShareAnswer): FileSharer => ({ shareFile: async () => answer, shareText: async () => answer });
const file: ExportFile = { kind: "standings", name: "friday-lives-standings.csv", text: "a,b\n", mime: "text/csv" };

test("F13: a copied summary and a downloaded CSV each say so; a failure still says so", async () => {
  assert.equal(await shareExport(sharer("copied"), { summary: "Results" }), SUMMARY_COPIED);
  assert.equal(await shareExport(sharer("downloaded"), file), downloadedLine(file.name));
  assert.equal(downloadedLine(file.name), "Saved friday-lives-standings.csv to your downloads.");
  assert.equal(await shareExport(sharer("shared"), file), null);
  assert.equal(await shareExport(sharer("failed"), { summary: "Results" }), SHARE_FAILED);
});

test("F13: on the web build the summary tries the browser's share sheet, then the clipboard; a CSV download answers downloaded", () => {
  const sheet = read("components/director/export/share-sheet.ts");
  assert.ok(sheet.includes('if (Platform.OS === "web") return shareTextOnWeb(text);'));
  assert.match(sheet, /clipboard\.writeText\(text\);\s*return "copied";/);
  assert.match(sheet, /revokeObjectURL\(url\), 1000\);\s*return "downloaded";/);
  // A confirmation isn't drawn as a warning.
  assert.ok(read("app/director/[id]/manage.tsx").includes("said === SHARE_FAILED ? <Alert text={said} />"));
});

test("F15: on the manage screen the cancelled banner leaves Reopen to the menu", () => {
  assert.ok(read("app/director/[id]/_layout.tsx").includes('<CancelledBanner reopen={!pathname.endsWith("/manage")} />'));
  assert.match(read("components/director/manage/cancelled-banner.tsx"), /\{offerReopen \? \(\s*<Button/);
});

test("F17: the Remove card's button says it opens sharing, not that it copies", () => {
  const manage = read("app/director/[id]/manage.tsx");
  assert.equal(manage.includes("<Text>Copy director link</Text>"), false);
  assert.ok(manage.includes("<Text>Share or copy the director link</Text>"));
});
