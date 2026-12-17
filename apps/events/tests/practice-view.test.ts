// Issue #293: the practice screens' own logic (lib/practice-view.ts), each
// journey step's form-to-request and labels, plus source checks on the
// screens: one dark theme (colours only as tokens), every route the screens
// call exists on the server, and a share page that keeps its link private.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { library, type LibraryDrill } from "@runout/domain/drills";
import { practiceRoute } from "@runout/api/contract";
import {
  drillBody,
  drillForm,
  emptyDrillForm,
  formatSeconds,
  localDay,
  readNumber,
  readSeconds,
  rowOfField,
  scoreLabel,
  sessionBody,
  sessionForm,
  shareUrl,
  sparkline,
  toJson,
  valueHint,
} from "../lib/practice-view.ts";

const lib = library([]);
const own: LibraryDrill = { id: "custom:0b7d6a8e-2a51-4c1e-9a0f-4f2b9b1c0d11", kind: "custom", name: "Mine", setup: "s", goal: "", skill: "safety", level: "club", scoreKind: "time", outOf: null, shared: false, updatedAt: null };

test("score labels by kind", () => {
  assert.equal(scoreLabel({ scoreKind: "count", outOf: 10, value: 7 }), "7 of 10");
  assert.equal(scoreLabel({ scoreKind: "points", outOf: 100, value: 64 }), "64 of 100 points");
  assert.equal(scoreLabel({ scoreKind: "time", outOf: null, value: 83.4 }), "1:23.4");
  assert.equal(formatSeconds(45), "45.0 s");
  assert.equal(formatSeconds(605.05), "10:05.1");
  assert.equal(valueHint({ scoreKind: "count", outOf: 10 }), "Made, out of 10");
  assert.equal(valueHint({ scoreKind: "time", outOf: null }), "Seconds");
});

test("numbers typed in boxes: plain, decimal comma, minutes and seconds; anything else is NaN for the server to name", () => {
  assert.equal(readNumber(" 7 "), 7);
  assert.equal(readNumber("7,5"), 7.5);
  assert.ok(Number.isNaN(readNumber("")));
  assert.ok(Number.isNaN(readNumber("7 balls")));
  assert.equal(readSeconds("1:23.4"), 83.4);
  assert.equal(readSeconds("83"), 83);
  assert.equal(readSeconds("2:05,5"), 125.5);
  assert.ok(Number.isNaN(readSeconds("1:75")));
  assert.equal(toJson({ value: Number.NaN }), '{"value":"not a number"}');
});

test("new and edited drill: the form round-trips and a time drill sends no top score", () => {
  const form = { ...emptyDrillForm(), name: "A", setup: "B", outOf: "15" };
  assert.deepEqual(drillBody(form), { name: "A", setup: "B", goal: "", skill: "potting", level: "starter", scoreKind: "count", outOf: 15 });
  assert.equal(drillBody({ ...form, scoreKind: "time" }).outOf, null);
  assert.deepEqual(drillBody(drillForm(lib[0])), { name: lib[0].name, setup: lib[0].setup, goal: lib[0].goal, skill: lib[0].skill, level: lib[0].level, scoreKind: lib[0].scoreKind, outOf: lib[0].outOf });
});

test("log and edit a session: rows without a drill are left out, times read as seconds, errors land on their row", () => {
  const drills = [...lib, own];
  const form = {
    practisedOn: "2026-12-17",
    notes: "n",
    rows: [
      { key: "a", drillId: "builtin:rail-lag", value: "21" },
      { key: "b", drillId: "", value: "9" },
      { key: "c", drillId: own.id, value: "1:02.5" },
    ],
  };
  assert.deepEqual(sessionBody(form, drills), { practisedOn: "2026-12-17", notes: "n", scores: [{ drillId: "builtin:rail-lag", value: 21 }, { drillId: own.id, value: 62.5 }] });
  assert.equal(rowOfField("scores.1.value", form), "c", "the server's index counts only rows with a drill");
  assert.equal(rowOfField("practisedOn", form), null);
  const back = sessionForm({ id: "s", practisedOn: "2026-12-17", notes: "n", updatedAt: "", scores: [{ drillId: own.id, drillName: "Mine", scoreKind: "time", outOf: null, value: 62.5, source: "manual" }] });
  assert.deepEqual(sessionBody(back, drills).scores, [{ drillId: own.id, value: 62.5 }], "an edit sends back what was logged");
});

test("the day defaults to the device's own day", () => {
  assert.equal(localDay(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
});

test("progress line: better is higher, for times too", () => {
  assert.equal(sparkline([], "count"), "");
  assert.equal(sparkline([{ value: 5, percent: 50 }], "count"), "0,16");
  assert.equal(sparkline([{ value: 0, percent: 0 }, { value: 10, percent: 100 }], "count"), "0,32 120,0");
  assert.equal(sparkline([{ value: 300, percent: null }, { value: 200, percent: null }], "time"), "0,32 120,0", "the faster time sits at the top");
});

test("every route the screens call is one the server answers", () => {
  const src = readFileSync(new URL("../components/practice.tsx", import.meta.url), "utf8") + readFileSync(new URL("../components/practice-shared.tsx", import.meta.url), "utf8");
  const calls = [...src.matchAll(/practiceCall<?[^(]*\(\s*"(GET|POST|PUT|DELETE)",\s*(`[^`]*`|"[^"]*"|drillPath\([^)]*\))/g)].map(([, method, path]) => [method, path.trim()]);
  assert.ok(calls.length >= 10, `found ${calls.length} calls`);
  const sample = (path: string) =>
    path
      .replace(/`/g, "")
      .replace(/^"|"$/g, "")
      .replace(/\$\{drillPath\([^)]*\)\}|drillPath\([^)]*\)/, "/drills/custom%3A0b7d6a8e-2a51-4c1e-9a0f-4f2b9b1c0d11")
      .replace(/\$\{encodeURIComponent\(link\)\}/, "t".repeat(32))
      .replace(/\$\{s(ession)?\.id\}/, "0b7d6a8e-2a51-4c1e-9a0f-4f2b9b1c0d11");
  for (const [method, path] of calls) assert.ok(practiceRoute(method, `/api/v1/practice${sample(path)}`), `${method} ${path} -> ${sample(path)}`);
});

test("one dark theme: practice styles use colour tokens only, with no light variant", () => {
  const css = readFileSync(new URL("../app/practice.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|prefers-color-scheme|\.light\b/i);
});

test("a share link's page is kept out of search engines and referrers", () => {
  const page = readFileSync(new URL("../app/practice/shared/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /index: false/);
  assert.match(page, /referrer: "no-referrer"/);
  assert.equal(shareUrl("https://x.test", "t".repeat(32)), `https://x.test/practice/shared/${"t".repeat(32)}`);
});
