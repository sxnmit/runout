// Practice, "Your data" tab (lib/practice-data.ts, components/practice-data.tsx):
// download a copy of all my practice and delete all of it, through the same two
// server routes the phone's /drills/data screen uses. Deleting needs two steps:
// the first says what goes, the second needs DELETE typed; nothing is sent
// before both.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { practiceRoute } from "@runout/api/contract";
import type { ForgetReply, PracticeExportReply } from "@runout/api/contract";
import type { PracticeResult } from "../lib/practice-api.ts";
import {
  DELETE_WORD,
  IDLE,
  askDelete,
  begin,
  canDelete,
  canKeep,
  canStart,
  cancel,
  countsOf,
  createStepper,
  deleteConfirmed,
  exportFile,
  forgotLine,
  runDelete,
  runExport,
  typed,
  whatGoes,
  type DataDeps,
  type DataState,
} from "../lib/practice-data.ts";

const drill = (id: string, shareToken: string | null) => ({
  id: `custom:${id}`,
  kind: "custom" as const,
  name: `Drill ${id}`,
  setup: "",
  goal: "",
  skill: "safety" as const,
  level: "club" as const,
  scoreKind: "count" as const,
  outOf: 10,
  shared: shareToken !== null,
  updatedAt: "2027-01-01T00:00:00.000Z",
  shareToken,
  createdAt: "2027-01-01T00:00:00.000Z",
});
const score = { drillId: "custom:a", drillName: "Drill a", scoreKind: "count" as const, outOf: 10, value: 7, source: "custom" as const };
const session = (id: string, scores: number) => ({ id, practisedOn: "2027-01-02", notes: "", updatedAt: "2027-01-02T00:00:00.000Z", scores: Array.from({ length: scores }, () => score) });

const full: PracticeExportReply = {
  exportedAt: "2027-01-03T18:30:00.000Z",
  drills: [drill("a", "tok-1"), drill("b", null), drill("c", "tok-2")] as unknown as PracticeExportReply["drills"],
  sessions: [session("s1", 3), session("s2", 1)] as unknown as PracticeExportReply["sessions"],
};
const empty: PracticeExportReply = { exportedAt: "2027-01-03T18:30:00.000Z", drills: [], sessions: [] };

type Sent = { method: string; path: string; token: string };

/** A fake server: answers each call from `answers` by "METHOD path", and records what was sent. */
function fake(answers: Record<string, PracticeResult<unknown>>, save: DataDeps["save"] = () => {}) {
  const sent: Sent[] = [];
  const saved: { name: string; text: string }[] = [];
  const deps: DataDeps = {
    token: "tok-abc",
    call: async <T>(method: "GET" | "DELETE", path: string, opts: { token: string }) => {
      sent.push({ method, path, token: opts.token });
      const a = answers[`${method} ${path}`];
      if (!a) throw new Error(`unexpected ${method} ${path}`);
      return a as PracticeResult<T>;
    },
    save: async (name, text) => {
      saved.push({ name, text });
      await save(name, text);
    },
  };
  return { deps, sent, saved };
}
const ok = <T>(data: T): PracticeResult<T> => ({ ok: true, data });
const refused = (message: string): PracticeResult<never> => ({ ok: false, error: { code: "rate-limited", message, fields: [] } });

test("download reads GET /practice/export with the sign-in and saves one dated JSON file", async () => {
  const { deps, sent, saved } = fake({ "GET /export": ok(full) });
  const next = await runExport(deps);
  assert.deepEqual(sent, [{ method: "GET", path: "/export", token: "tok-abc" }]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, "runout-practice-2027-01-03.json");
  assert.deepEqual(JSON.parse(saved[0].text), full);
  assert.deepEqual(next, { step: "idle", busy: false, note: { tone: "ok", text: "Saved 3 drills and 2 sessions as runout-practice-2027-01-03.json." } });
  assert.deepEqual(exportFile(empty).name, "runout-practice-2027-01-03.json");
});

test("download: a refusal or a browser that can't save says so and saves nothing more", async () => {
  const r1 = fake({ "GET /export": refused("Too many requests. Try again in a minute.") });
  assert.deepEqual(await runExport(r1.deps), { step: "idle", busy: false, note: { tone: "warn", text: "Too many requests. Try again in a minute." } });
  assert.equal(r1.saved.length, 0);
  const r2 = fake({ "GET /export": ok(full) }, () => {
    throw new Error("blocked");
  });
  const next = await runExport(r2.deps);
  assert.equal(next.step === "idle" && next.note?.tone, "warn");
  assert.match(next.step === "idle" ? (next.note?.text ?? "") : "", /Couldn't save the file/);
});

test("the confirm step says exactly what goes and what stays", () => {
  const c = countsOf(full);
  assert.deepEqual(c, { drills: 3, shared: 2, sessions: 2, scores: 4 });
  assert.deepEqual(whatGoes(c), {
    goes: ["3 drills you wrote", "2 share links (anyone with the link loses it)", "2 practice sessions and the 4 scores in them"],
    stays: "Built-in drills and your Runout account stay. This can't be undone.",
  });
  assert.deepEqual(whatGoes({ drills: 1, shared: 1, sessions: 1, scores: 1 }).goes, ["1 drill you wrote", "1 share link (anyone with the link loses it)", "1 practice session and the 1 score in them"]);
  // Lines for nothing are left out.
  assert.deepEqual(whatGoes({ drills: 0, shared: 0, sessions: 2, scores: 0 }).goes, ["2 practice sessions and the 0 scores in them"]);
  assert.deepEqual(whatGoes({ drills: 2, shared: 0, sessions: 0, scores: 0 }).goes, ["2 drills you wrote"]);
});

test("delete, step one: reads the export to count, sends no delete, and opens the confirm step", async () => {
  const { deps, sent } = fake({ "GET /export": ok(full) });
  const state = await askDelete(deps);
  assert.deepEqual(sent.map((s) => `${s.method} ${s.path}`), ["GET /export"]);
  assert.deepEqual(state, { step: "confirm", counts: { drills: 3, shared: 2, sessions: 2, scores: 4 }, typed: "", busy: false, problem: null });
  assert.equal(canDelete(state), false);
});

test("delete with nothing saved: no confirm step and no delete call", async () => {
  const { deps, sent } = fake({ "GET /export": ok(empty) });
  const state = await askDelete(deps);
  assert.deepEqual(state, { step: "idle", busy: false, note: { tone: "ok", text: "You have no practice saved, so there is nothing to delete." } });
  assert.deepEqual(sent.map((s) => s.method), ["GET"]);
});

test("delete, step one refused: says why and stays out of the confirm step", async () => {
  const { deps } = fake({ "GET /export": refused("Couldn't reach Runout.") });
  assert.deepEqual(await askDelete(deps), { step: "idle", busy: false, note: { tone: "warn", text: "Couldn't reach Runout." } });
});

test("the Delete button only works once DELETE is typed (any case, spaces trimmed)", () => {
  const open: DataState = { step: "confirm", counts: countsOf(full), typed: "", busy: false, problem: null };
  assert.equal(DELETE_WORD, "DELETE");
  for (const t of ["", "DELET", "delete it", "DELETEE", "yes"]) assert.equal(canDelete(typed(open, t)), false, t);
  for (const t of ["DELETE", "delete", " Delete "]) assert.equal(canDelete(typed(open, t)), true, t);
  assert.equal(deleteConfirmed("DELETE"), true);
  // Busy (a call on its way) or outside the confirm step: never.
  assert.equal(canDelete({ ...typed(open, "DELETE"), busy: true } as DataState), false);
  assert.equal(canDelete(IDLE), false);
  // Typing outside the confirm step changes nothing; typing clears an earlier problem.
  assert.equal(typed(IDLE, "DELETE"), IDLE);
  assert.equal((typed({ ...open, problem: "x" }, "D") as { problem: string | null }).problem, null);
});

test("delete, step two: sends nothing until DELETE is typed, then DELETE /practice once", async () => {
  const { deps, sent } = fake({ "GET /export": ok(full), "DELETE ": ok<ForgetReply>({ drills: 3, sessions: 2 }) });
  let state = await askDelete(deps);
  // Not typed yet: nothing sent, still asking.
  assert.equal(await runDelete(state, deps), state);
  state = typed(state, "DELE");
  assert.equal(await runDelete(state, deps), state);
  // From the idle state nothing is sent either.
  assert.equal(await runDelete(IDLE, deps), IDLE);
  assert.deepEqual(sent.map((s) => `${s.method} ${s.path}`), ["GET /export"]);

  state = typed(state, "DELETE");
  const done = await runDelete(state, deps);
  assert.deepEqual(sent.slice(1), [{ method: "DELETE", path: "", token: "tok-abc" }]);
  assert.deepEqual(done, { step: "idle", busy: false, note: { tone: "ok", text: "Deleted 3 drills and 2 sessions. Your account stays." } });
  // The empty path is the server's delete-all route.
  assert.equal(practiceRoute("DELETE", "/api/v1/practice")?.name, "DELETE /api/v1/practice");
  assert.equal(practiceRoute("GET", "/api/v1/practice/export")?.name, "GET /api/v1/practice/export");
});

test("delete refused: stays on the confirm step with the reason and the typed word", async () => {
  const { deps } = fake({ "DELETE ": refused("Too many requests. Try again in a minute.") });
  const state: DataState = { step: "confirm", counts: countsOf(full), typed: "DELETE", busy: true, problem: null };
  assert.deepEqual(await runDelete(state, deps), { ...state, busy: false, problem: "Too many requests. Try again in a minute." });
});

test("Keep my practice backs out with nothing deleted", () => {
  assert.deepEqual(cancel(), IDLE);
  assert.equal(forgotLine({ drills: 1, sessions: 1 }), "Deleted 1 drill and 1 session. Your account stays.");
  assert.equal(forgotLine({ drills: 0, sessions: 5 }), "Deleted 0 drills and 5 sessions. Your account stays.");
});

test("while a call is out, a second press sends nothing: DELETE goes once", async () => {
  const sent: string[] = [];
  let answer: (r: PracticeResult<ForgetReply>) => void = () => {};
  const deps: DataDeps = {
    token: "tok-abc",
    call: <T>(method: "GET" | "DELETE", path: string) => {
      sent.push(`${method} ${path}`);
      return new Promise<PracticeResult<T>>((resolve) => {
        answer = resolve as typeof answer;
      });
    },
    save: () => {},
  };
  const drawn: DataState[] = [];
  const step = createStepper((s) => drawn.push(s));
  const confirm: DataState = { step: "confirm", counts: countsOf(full), typed: "DELETE", busy: false, problem: null };
  // Two presses before the screen redraws: both see the same not-busy state.
  const first = step(confirm, () => runDelete(confirm, deps));
  const second = step(confirm, () => runDelete(confirm, deps));
  assert.equal(await second, null);
  // The screen shows busy while the call is out, so every button is off.
  assert.deepEqual(drawn, [begin(confirm)]);
  assert.equal(drawn[0].busy, true);
  assert.equal(canDelete(drawn[0]), false);
  assert.equal(canKeep(drawn[0]), false);
  await Promise.resolve();
  answer(ok({ drills: 3, sessions: 2 }));
  const done = await first;
  assert.deepEqual(sent, ["DELETE "]);
  assert.equal(done?.step, "idle");
  assert.equal(drawn.at(-1), done);
  // A state already drawn busy is refused too.
  assert.equal(await step(begin(IDLE), () => runExport(deps)), null);
  assert.deepEqual(sent, ["DELETE "]);
});

test("after a step ends the next press goes through, and a step that throws puts the screen back", async () => {
  const drawn: DataState[] = [];
  const step = createStepper((s) => drawn.push(s));
  const from: DataState = { step: "idle", note: null, busy: false };
  assert.equal(await step(from, async () => { throw new Error("boom"); }), null);
  assert.deepEqual(drawn, [begin(from), from]);
  const note: DataState = { step: "idle", busy: false, note: { tone: "ok", text: "Saved." } };
  assert.equal(await step(from, async () => note), note);
  assert.equal(drawn.at(-1), note);
});

test("Download and Delete… only work when idle and not busy; Keep only in the confirm step and not busy", () => {
  const confirm: DataState = { step: "confirm", counts: countsOf(full), typed: "DEL", busy: false, problem: null };
  assert.equal(canStart(IDLE), true);
  assert.equal(canStart(begin(IDLE)), false);
  // Download during the confirm step would close it and drop the typed word.
  assert.equal(canStart(confirm), false);
  assert.equal(canKeep(confirm), true);
  assert.equal(canKeep(begin(confirm)), false);
  assert.equal(canKeep(IDLE), false);
  assert.deepEqual(begin(confirm), { ...confirm, busy: true });
});

// Source checks on the screens.
const tab = readFileSync(new URL("../components/practice-data.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../components/practice.tsx", import.meta.url), "utf8");

test("the tab wires each button to its step: download, ask, typed word, delete, keep", () => {
  assert.match(tab, /onClick=\{\(\) => void step\(state, \(\) => runExport\(deps\)\)\}[^>]*>\s*Download my practice/);
  assert.match(tab, /onClick=\{\(\) => void step\(state, \(\) => askDelete\(deps\)\)\}[^>]*>\s*Delete all my practice…/);
  assert.match(tab, /onChange=\{\(e\) => setState\(typed\(state, e\.target\.value\)\)\}/);
  assert.match(tab, /if \(!canDelete\(state\)\) return;\s*const next = await step\(state, \(\) => runDelete\(state, deps\)\);\s*if \(next\?\.step === "idle"\) await onDeleted\(\);/);
  assert.match(tab, /<button type="submit" className="btn danger" disabled=\{!canDelete\(state\)\}>\s*Delete everything/);
  assert.match(tab, /disabled=\{!canKeep\(state\)\} onClick=\{\(\) => setState\(cancel\(\)\)\}>\s*Keep my practice/);
  // One stepper for the tab's life, so a second press mid-call is dropped.
  assert.match(tab, /const \[step\] = useState\(\(\) => createStepper\(setState\)\);/);
  assert.equal(tab.match(/disabled=\{!canStart\(state\)\} onClick=\{\(\) => void step\(state, \(\) => (runExport|askDelete)\(deps\)\)\}/g)?.length, 2);
  assert.doesNotMatch(tab, /setState\(\{ \.\.\.from, busy: true \}\)/);
  assert.match(tab, /whatGoes\(state\.counts\)\.goes\.map/);
  assert.match(tab, /whatGoes\(state\.counts\)\.stays/);
  assert.match(tab, /const deps: DataDeps = \{ call: practiceCall, token, save: download \}/);
  // runDelete is only reached from the confirm form's submit.
  assert.equal(tab.match(/runDelete\(/g)?.length, 1);
});

test("the practice page has a Your data tab for signed-in players, and offers sign-in when signed out", () => {
  assert.match(page, /\["library", "log", "progress", "data"\] as const/);
  assert.match(page, /data: "Your data"/);
  assert.match(page, /disabled=\{t !== "library" && !token\}/);
  assert.match(page, /\{tab === "data" && token && <DataTab token=\{token\} onDeleted=\{reload\} \/>\}/);
  assert.match(page, /token === null && \([\s\S]{0,120}<Link href="\/account\/sign-in">Sign in<\/Link>[^<]*download or delete your practice data/);
});

test("keyboard focus follows the confirm step: into the DELETE box when it opens, back to its button when it closes", () => {
  assert.match(tab, /<input\s+ref=\{word\}\s+id=\{wordId\}/);
  assert.match(tab, /<button ref=\{opener\} type="button" className="btn danger"/);
  assert.match(tab, /\(state\.step === "confirm" \? word\.current : opener\.current\)\?\.focus\(\);\s*\}, \[state\.step\]\);/);
  assert.match(tab, /if \(shown\.current === state\.step\) return;\s*shown\.current = state\.step;/);
});

test("a refusal banner has its own warning style, from the theme's warn token", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = css.match(/\n\.banner\.warn \{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /border-color: var\(--warn\);/);
  assert.match(rule, /background: color-mix\(in srgb, var\(--warn\) \d+%, var\(--card\)\);/);
  assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b|rgba?\(/i);
  assert.match(tab, /className=\{`banner\$\{state\.note\.tone === "warn" \? " warn" : ""\}`\}/);
});

test("the Your data tab uses only theme tokens for colour", () => {
  assert.doesNotMatch(tab, /#[0-9a-f]{3,8}\b(?![-\w])|rgba?\(|hsla?\(|style=/i);
});
