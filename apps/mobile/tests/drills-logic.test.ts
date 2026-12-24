// PL12: the drills screens' logic. Forms are checked with the server's own rules, share
// links only open on Runout's host, progress bars, and the export and delete-all helpers.
import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryDrill } from "@runout/domain/drills";
import {
  bars,
  builtInLibrary,
  deleteConfirmed,
  drillBody,
  drillForm,
  drillScreen,
  drillsOf,
  emptyDrillForm,
  emptySessionForm,
  exportFile,
  forgotLine,
  formatSeconds,
  localDay,
  newRow,
  ownCountLine,
  readSeconds,
  rowOfField,
  scoreLabel,
  sessionBody,
  sessionForm,
  shareTokenFrom,
  shareUrl,
} from "../components/drills/logic.ts";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const NOW = new Date("2026-12-23T03:00:00Z");

const own: LibraryDrill = {
  id: "custom:0b7d8f5e-2c1a-4f3e-9d6b-1a2b3c4d5e6f",
  kind: "custom",
  name: "Stop shot ladder",
  setup: "Cue ball a diamond from the object ball.",
  goal: "",
  skill: "cue-ball",
  level: "club",
  scoreKind: "count",
  outOf: 10,
  shared: false,
  updatedAt: "2026-12-20T00:00:00.000Z",
};
const timed: LibraryDrill = { ...own, id: "custom:1b7d8f5e-2c1a-4f3e-9d6b-1a2b3c4d5e6f", name: "Rack run", scoreKind: "time", outOf: null };
const drills = [...builtInLibrary(), own, timed];

test("signed out, the library is the built-in drills, and the skill filter narrows it", () => {
  const lib = builtInLibrary();
  assert.ok(lib.length >= 10);
  assert.ok(lib.every((d) => d.kind === "builtin" && d.id.startsWith("builtin:")));
  const potting = drillsOf(lib, "potting");
  assert.ok(potting.length > 0 && potting.length < lib.length);
  assert.ok(potting.every((d) => d.skill === "potting"));
  assert.equal(drillsOf(lib, null).length, lib.length);
  assert.equal(ownCountLine(drills, 200), "2 of 200 of your own drills");
});

test("a new drill form is refused with the server's words under the right box", () => {
  assert.deepEqual(drillBody(emptyDrillForm()), { ok: false, errors: { name: "Give the drill a name." } });
  const noSetup = drillBody({ ...emptyDrillForm(), name: "Ladder" });
  assert.deepEqual(noSetup, { ok: false, errors: { setup: "Say how to set the drill up." } });
  const badTries = drillBody({ ...emptyDrillForm(), name: "Ladder", setup: "Line them up", outOf: "0" });
  assert.equal(!badTries.ok && Object.keys(badTries.errors)[0], "outOf");
});

test("a good drill form becomes a cleaned body; time drills send no out-of", () => {
  const ok = drillBody({ ...emptyDrillForm(), name: "  Ladder  ", setup: "Line\u200b them up", outOf: "15" });
  assert.deepEqual(ok, { ok: true, body: { name: "Ladder", setup: "Line them up", goal: "", skill: "potting", level: "starter", scoreKind: "count", outOf: 15 } });
  const t = drillBody({ ...drillForm(timed), outOf: "junk" });
  assert.equal(t.ok && t.body.outOf, null);
  assert.deepEqual(drillForm(own).outOf, "10");
});

test("a session starts today with the drill the player came from", () => {
  const f = emptySessionForm(NOW, own.id);
  assert.equal(f.practisedOn, localDay(NOW));
  assert.equal(f.rows.length, 1);
  assert.equal(f.rows[0].drillId, own.id);
});

test("a session body reads times as m:ss and leaves out rows with no drill", () => {
  const form = { practisedOn: "2026-12-22", notes: " good night ", rows: [{ ...newRow(own.id), value: "7" }, newRow(), { ...newRow(timed.id), value: "1:23.4" }] };
  const r = sessionBody(form, drills, NOW);
  assert.deepEqual(r, {
    ok: true,
    body: {
      practisedOn: "2026-12-22",
      notes: "good night",
      scores: [
        { drillId: own.id, value: 7 },
        { drillId: timed.id, value: 83.4 },
      ],
    },
  });
  assert.equal(readSeconds("83,5"), 83.5);
});

test("a bad score shows under its own row, counting only rows with a drill", () => {
  const blank = newRow();
  const bad = { ...newRow(own.id), value: "11" };
  const form = { practisedOn: "2026-12-22", notes: "", rows: [{ ...newRow(own.id), value: "3" }, blank, bad] };
  const r = sessionBody(form, drills, NOW);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.errors[bad.key], "You can't make more than the 10 tries.");
  assert.equal(r.errors["scores.1.value"], "You can't make more than the 10 tries.");
  assert.equal(rowOfField("scores.1.value", form), bad.key);
  assert.equal(rowOfField("notes", form), null);
});

test("a session needs a score, a real day, and no day after tomorrow", () => {
  assert.deepEqual(sessionBody({ practisedOn: "2026-12-22", notes: "", rows: [newRow()] }, drills, NOW), { ok: false, errors: { scores: "Add at least one score." } });
  const row = { ...newRow(own.id), value: "5" };
  assert.equal(Object.keys((sessionBody({ practisedOn: "2026-02-30", notes: "", rows: [row] }, drills, NOW) as { errors: object }).errors)[0], "practisedOn");
  assert.equal(sessionBody({ practisedOn: "2026-12-24", notes: "", rows: [row] }, drills, NOW).ok, true);
  assert.equal(sessionBody({ practisedOn: "2026-12-25", notes: "", rows: [row] }, drills, NOW).ok, false);
});

test("a deleted drill's score can't be sent again", () => {
  const form = { practisedOn: "2026-12-22", notes: "", rows: [{ ...newRow("custom:9b7d8f5e-2c1a-4f3e-9d6b-1a2b3c4d5e6f"), value: "4" }] };
  const r = sessionBody(form, drills, NOW);
  assert.equal(!r.ok && r.errors[form.rows[0].key], "That drill isn't in your library any more.");
});

test("an old session refills the form, times in m:ss", () => {
  const f = sessionForm({
    id: "s1",
    practisedOn: "2026-12-01",
    notes: "n",
    updatedAt: "2026-12-01T00:00:00Z",
    scores: [{ drillId: timed.id, drillName: "Rack run", scoreKind: "time", outOf: null, value: 83.4, source: "manual" }],
  });
  assert.equal(f.rows[0].value, "1:23.4");
  assert.equal(sessionBody(f, drills, NOW).ok, true);
});

test("scores read like the website", () => {
  assert.equal(scoreLabel({ scoreKind: "count", outOf: 10, value: 7 }), "7 of 10");
  assert.equal(scoreLabel({ scoreKind: "points", outOf: 100, value: 64 }), "64 of 100 points");
  assert.equal(formatSeconds(83.4), "1:23.4");
  assert.equal(formatSeconds(9.95), "10.0 s");
});

test("share links: Runout's host and runout:// open, look-alikes and other paths don't", () => {
  assert.equal(shareUrl(TOKEN), `https://runout-dev.vercel.app/practice/shared/${TOKEN}`);
  assert.equal(shareTokenFrom(shareUrl(TOKEN)), TOKEN);
  assert.equal(shareTokenFrom(`  ${TOKEN} `), TOKEN);
  assert.equal(shareTokenFrom(`runout://drills/shared/${TOKEN}`), TOKEN);
  assert.equal(shareTokenFrom(`https://runout-dev.vercel.app.evil.example/practice/shared/${TOKEN}`), null);
  assert.equal(shareTokenFrom(`http://runout-dev.vercel.app/practice/shared/${TOKEN}`), null);
  assert.equal(shareTokenFrom(`https://runout-dev.vercel.app/live/${TOKEN}`), null);
  assert.equal(shareTokenFrom(`https://runout-dev.vercel.app/practice/shared/short`), null);
  assert.equal(shareTokenFrom("hello"), null);
  assert.equal(drillScreen(own.id), `/drills/${encodeURIComponent(own.id)}`);
});

test("progress bars: percent for scored drills, best time tallest", () => {
  assert.deepEqual(bars([{ value: 5, percent: 50 }, { value: 10, percent: 100 }, { value: 0, percent: 0 }], "count"), [0.5, 1, 0.04]);
  const t = bars([{ value: 90, percent: null }, { value: 60, percent: null }, { value: 75, percent: null }], "time");
  assert.equal(t[1], 1);
  assert.equal(t[0], 0.15);
  assert.ok(t[2] > t[0] && t[2] < t[1]);
  assert.deepEqual(bars([{ value: 60, percent: null }, { value: 60, percent: null }], "time"), [1, 1]);
  assert.deepEqual(bars([], "points"), []);
});

test("the export is the server's reply as dated JSON", () => {
  const reply = { exportedAt: "2026-12-23T01:00:00.000Z", drills: [{ ...own, shareToken: null, createdAt: "2026-12-20T00:00:00.000Z" }], sessions: [] };
  const f = exportFile(reply);
  assert.equal(f.name, "runout-practice-2026-12-23.json");
  assert.deepEqual(JSON.parse(f.text), reply);
});

test("delete-all needs the word typed, and says what went", () => {
  assert.equal(deleteConfirmed(""), false);
  assert.equal(deleteConfirmed("delet"), false);
  assert.equal(deleteConfirmed(" delete "), true);
  assert.equal(deleteConfirmed("DELETE"), true);
  assert.equal(forgotLine({ drills: 1, sessions: 0 }), "Deleted 1 drill and 0 sessions. Your account stays.");
  assert.equal(forgotLine({ drills: 3, sessions: 12 }), "Deleted 3 drills and 12 sessions. Your account stays.");
});
