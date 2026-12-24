// UI QA on PR 363 (DMS8), minors 1, 3, 4 and 5 (/tmp/team/qa/director/dms8-findings.md); minors 6,
// 7 and 8 are PR 369's (tests/fix-dms8-qa.test.ts). Rules are tested as plain functions; screens
// can't render in Node, so their wiring is read from the source, as dms8-screens.test.ts does, and
// the focus hook runs with stand-ins for React and React Native.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { teamSignupProblems, type TeamSignupProblem } from "@runout/domain/team-signup";
import { toPublic, type PublicTeamEvent } from "@runout/domain/teams";
import { WALK_IN_QUERY, opensForWalkIn, paidTone } from "../lib/director/check-in.ts";
import { blankJoin, joinForm, joinInput, liveProblems, sentence, type TeamJoinDraft } from "../lib/team-signup.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

// Minor 1: "Not paid" was a solid danger-coloured block, and the button changed width when it flipped.

test("minor 1: Paid wears the success tone and Not paid the neutral one, never danger", () => {
  assert.equal(paidTone(true), "ok");
  assert.equal(paidTone(false), "neutral");
  const v = read("components/director/signups/check-in.tsx");
  assert.ok(v.includes("paidTone(row.paid.paid)"), "the button's look comes from paidTone");
  assert.doesNotMatch(v, /"destructive"/, "no danger button on a check-in row");
  assert.match(v, /ok:\s*\{\s*box:\s*"border-status-ok",\s*text:\s*"text-status-ok"\s*\}/);
  assert.match(v, /neutral:\s*\{\s*box:\s*"border-input",\s*text:\s*"text-muted-foreground"\s*\}/);
});

test("minor 1: Paid and Not paid are one fixed width with one variant, so Here doesn't move when it flips", () => {
  const v = read("components/director/signups/check-in.tsx");
  const button = /<Button\s+size="sm"\s+variant="outline"\s+className=\{cn\("w-28", PAID_TONE\[paidTone\(row\.paid\.paid\)\]\.box\)\}/;
  assert.match(v, button);
  assert.doesNotMatch(v, /variant=\{row\.paid/, "the variant no longer changes with paid");
});

// Minor 3: focus was dropped after Start's question, after a team card went, and Add a walk-in
// didn't put it in Name. The web keeps it: director.tsx focusNext, checkin.tsx's count, focusAdd.

type Hooks = { useRef<T>(v: T): { current: T }; useCallback<T>(fn: T): T; useEffect(fn: () => void): void };
type FocusNext = { focusNext(name: string | null): void; target(name: string): (node: unknown) => void };

/** lib/use-focus-next.ts with stand-in React hooks and React Native, run like a component. */
async function focusHarness(os: "web" | "ios") {
  const slots: unknown[] = [];
  let at = 0;
  let effects: (() => void)[] = [];
  const react: Hooks = {
    useRef: (v) => {
      const k = at++;
      if (!(k in slots)) slots[k] = { current: v };
      return slots[k] as { current: typeof v };
    },
    useCallback: (fn) => {
      const k = at++;
      if (!(k in slots)) slots[k] = fn;
      return slots[k] as typeof fn;
    },
    useEffect: (fn) => {
      at++;
      effects.push(fn);
    },
  };
  const a11y: number[] = [];
  const native = { Platform: { OS: os }, AccessibilityInfo: { setAccessibilityFocus: (tag: number) => a11y.push(tag) }, findNodeHandle: (n: { tag?: number }) => n.tag ?? null };
  const source = read("lib/use-focus-next.ts")
    .replace(/import \{([^}]+)\} from "react";/, "const {$1} = globalThis.__focusStubs.react;")
    .replace(/import \{([^}]+)\} from "react-native";/, "const {$1} = globalThis.__focusStubs.native;");
  assert.doesNotMatch(source, /^import /m, "every import is stood in");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "focus-next-"));
  writeFileSync(join(dir, "use-focus-next.mjs"), js);
  (globalThis as Record<string, unknown>).__focusStubs = { react, native };
  const mod = (await import(pathToFileURL(join(dir, "use-focus-next.mjs")).href)) as { useFocusNext(first?: string | null): FocusNext };
  rmSync(dir, { recursive: true, force: true });
  /** One render: the hook, then the refs of what is drawn (React's commit), then the effects. */
  const render = (first: string | null, drawn: Record<string, unknown>) => {
    at = 0;
    effects = [];
    const out = mod.useFocusNext(first);
    for (const [name, node] of Object.entries(drawn)) out.target(name)(node);
    for (const e of effects) e();
    return out;
  };
  return { render, a11y };
}

const node = (tag = 1) => {
  const n = { tag, focused: 0, focus: () => (n.focused += 1) };
  return n;
};

test("minor 3: the focus hook moves focus once its target is drawn, then leaves it alone", async () => {
  const h = await focusHarness("web");
  const back = node();
  // Opened straight into the question while the sign-up list is still read: Back isn't drawn yet.
  h.render("back", {});
  assert.equal(back.focused, 0);
  h.render("back", { back });
  assert.equal(back.focused, 1, "Back takes the focus as soon as the question shows");
  h.render("back", { back });
  assert.equal(back.focused, 1, "and only once");
  const start = node();
  const hook = h.render("back", { back });
  hook.focusNext("start");
  h.render("back", { start });
  assert.equal(start.focused, 1, "after Back, Start gets the focus back");
});

test("minor 3: a target taken off screen is dropped, so a second Start never focuses the old Back", async () => {
  const h = await focusHarness("web");
  const start = node();
  const back = node();
  // Start asks: Back shows and takes the focus.
  let hook = h.render(null, { start });
  hook.focusNext("back");
  h.render(null, { back, start: null });
  assert.equal(back.focused, 1);
  // Back: the question goes (React detaches Back's ref) and Start takes the focus.
  hook = h.render(null, { back: null, start });
  hook.focusNext("start");
  h.render(null, { start });
  assert.equal(start.focused, 1);
  // Start again while the list is read: the question isn't drawn yet, so nothing is focused.
  hook = h.render(null, { start: null });
  hook.focusNext("back");
  h.render(null, {});
  assert.equal(back.focused, 1, "the old Back, no longer on screen, never takes the focus");
  // The question shows with a new Back: that one takes it.
  const back2 = node();
  h.render(null, { back: back2 });
  assert.equal(back2.focused, 1);
  assert.equal(back.focused, 1);
});

test("minor 3: on a phone the hook moves the screen reader's focus", async () => {
  const h = await focusHarness("ios");
  const heading = node(42);
  const hook = h.render(null, { heading });
  assert.deepEqual(h.a11y, [], "nothing moves until a tap asks");
  hook.focusNext("heading");
  h.render(null, { heading });
  assert.deepEqual(h.a11y, [42]);
});

test("minor 3: Start's question focuses Back, and Back gives the focus to Start, from both Start buttons", () => {
  const round = read("app/director/[id]/round.tsx");
  assert.ok(round.includes('useFocusNext<"back" | "start">(asksOnOpen(ask) ? "back" : null)'), "opened from the Players tab's Start, Back takes the focus");
  assert.ok(round.includes('ref={target("back")}'));
  assert.ok(round.includes('ref={target("start")}'));
  assert.match(round, /setAsking\(true\);\s*focusNext\("back"\);/);
  assert.match(round, /else focusNext\("start"\);/);
});

test("minor 3: check-in focuses its count when it opens and Back to sign-ups refocuses the button", () => {
  const v = read("components/director/signups/check-in.tsx");
  assert.ok(v.includes('useFocusNext<"count">("count")'));
  assert.ok(v.includes('ref={target("count")} tabIndex={-1}'));
  const tab = read("app/director/[id]/signups.tsx");
  assert.match(tab, /focusNext\("checkIn"\);\s*router\.setParams\(\{ view: "" \}\)/);
  assert.ok(tab.includes('ref={target("checkIn")}'));
});

test("minor 3: the focus wrappers carry the heading role, so VoiceOver still reads a heading", () => {
  const v = read("components/director/signups/check-in.tsx");
  assert.ok(v.includes('<View ref={target("count")} tabIndex={-1} accessible role="heading" aria-level={1}>'));
  assert.match(v, /<Text variant="display" role=\{undefined\} aria-level=\{undefined\}/, "no second heading inside it");
  const tab = read("app/director/team/[id]/signups.tsx");
  assert.ok(tab.includes('<View ref={target("asking")} tabIndex={-1} accessible role="heading" aria-level={2}>'));
  assert.match(tab, /<Text variant="h2" role=\{undefined\} aria-level=\{undefined\}>/, "no second heading inside it");
});

test("minor 3: Add a walk-in opens the Players tab with Name focused", () => {
  assert.equal(WALK_IN_QUERY, "add=walk-in");
  assert.equal(opensForWalkIn("walk-in"), true);
  assert.equal(opensForWalkIn(["walk-in"]), true);
  assert.equal(opensForWalkIn(undefined), false);
  assert.equal(opensForWalkIn("start"), false);
  assert.ok(read("app/director/[id]/signups.tsx").includes("/players?${WALK_IN_QUERY}"));
  assert.ok(read("app/director/[id]/players.tsx").includes("autoFocus={opensForWalkIn(opener)}"));
});

test("minor 3: Add team, Yes decline and Restore hand the focus to the Asking to join heading", () => {
  const tab = read("app/director/team/[id]/signups.tsx");
  assert.ok(tab.includes('ref={target("asking")} tabIndex={-1}'));
  assert.equal(tab.match(/focusNext\("asking"\);\s*void signups\.(add|decline|restore)\(/g)?.length, 3);
});

// Minors 4 and 5: the team join form.

/** A public team page: 3 players a team, SL cap 16, one team (Breakers) on the board. */
function page(): PublicTeamEvent {
  return toPublic(withTeams(teamEvent({}), ["Breakers"], [0]));
}

function draft(p: PublicTeamEvent, sls: [string, string, string], names: [string, string, string] = ["Gus", "Hal", "Ivy"]): TeamJoinDraft {
  return { ...blankJoin(p), teamName: "Cue Crew", captainName: "Gus", captainPhone: "416-555-0142", email: "", players: names.map((name, i) => ({ name, sl: sls[i] })) };
}

/** What a send finds on this draft, before anything goes out (the form's own check). */
const found = (p: PublicTeamEvent, d: TeamJoinDraft): TeamSignupProblem[] =>
  teamSignupProblems(joinInput(d), p, p.teams.map((t) => ({ name: t.name, players: t.players })));

test("minor 4: an over-cap total shows once (its own line, no repeat in the summary), as a sentence", () => {
  const p = page();
  assert.equal(p.slCap, 16);
  const over = draft(p, ["6", "6", "6"]);
  const problems = found(p, over);
  assert.deepEqual(
    problems.map((x) => x.field),
    ["slTotal"],
  );
  assert.equal(joinForm(p, over, problems, false, false).summary, null, "the line right above already says it");
  assert.equal(sentence(problems[0].message), "Combined skill level is 18. The cap is 16.");
  const v = read("components/live/team-join-form.tsx");
  assert.ok(v.includes("{sentence(message)}"), "field problems show as sentences");
});

test("minor 4: other single problems still get the summary by Send, with a full stop; sentences keep their own", () => {
  const p = page();
  const one: TeamSignupProblem[] = [{ field: "teamName", message: "Give the team a name" }];
  assert.equal(joinForm(p, draft(p, ["4", "4", "4"]), one, false, false).summary, "Give the team a name.");
  assert.equal(sentence("Sign-ups have closed."), "Sign-ups have closed.");
  assert.equal(sentence("Done!"), "Done!");
  assert.equal(sentence("Ann (and 1 more above)"), "Ann (and 1 more above)");
});

test("minor 5: lowering an SL updates the over-cap words, and fixing it clears them and the boxes", () => {
  const p = page();
  const sent = draft(p, ["6", "6", "6"]);
  const shown = { problems: found(p, sent), sent };
  const still = liveProblems(p, shown, draft(p, ["5", "6", "6"]));
  assert.deepEqual(
    still.map((x) => x.message),
    ["Combined skill level is 17. The cap is 16"],
    "the words follow the total",
  );
  assert.deepEqual(liveProblems(p, shown, draft(p, ["4", "6", "6"])), [], "16 of 16 is fine: no line, no amber boxes");
  assert.equal(joinForm(p, draft(p, ["4", "6", "6"]), liveProblems(p, shown, draft(p, ["4", "6", "6"])), false, false).summary, null);
});

test("minor 5: a problem the form found goes once fixed elsewhere; typing adds no new ones", () => {
  const p = page();
  const sent = draft(p, ["4", "4", "4"], ["Gus", "Gus", "Ivy"]);
  const shown = { problems: found(p, sent), sent };
  assert.deepEqual(
    shown.problems.map((x) => x.field),
    ["player-2-name"],
  );
  // Player 1 renamed: player 2 is no longer listed twice, though its own box didn't change.
  assert.deepEqual(liveProblems(p, shown, draft(p, ["4", "4", "4"], ["Hal", "Gus", "Ivy"])), []);
  // A name emptied after the send isn't flagged until the next Send.
  assert.deepEqual(liveProblems(p, shown, draft(p, ["4", "4", "4"], ["Gus", "Hal", ""])), []);
  assert.deepEqual(liveProblems(p, null, sent), [], "nothing before the first Send");
});

test("minor 5: the server's problems stay until their field changes; whole-request ones until the next Send", () => {
  const p = page();
  const sent = draft(p, ["4", "4", "4"]);
  const server: TeamSignupProblem[] = [{ field: "teamName", message: "That name is already taken" }];
  assert.deepEqual(liveProblems(p, { problems: server, sent }, { ...sent, email: "gus@example.com" }), server, "another field changed: it stays");
  assert.deepEqual(liveProblems(p, { problems: server, sent }, { ...sent, teamName: "Cue Crew 2" }), [], "the name changed: it goes");
  const whole: TeamSignupProblem[] = [{ field: null, message: "This event has reached its limit" }];
  assert.deepEqual(liveProblems(p, { problems: whole, sent }, { ...sent, teamName: "Other" }), whole);
});

test("minor 5: a server-found player problem goes only when that player's own box changes", () => {
  const p = page();
  const sent = draft(p, ["4", "4", "4"], ["Gus", "Hal", "Ivy"]);
  assert.deepEqual(found(p, sent), [], "the form itself finds nothing: these come from the server");
  const name: TeamSignupProblem[] = [{ field: "player-2-name", message: "Hal is already on Breakers" }];
  const shownName = { problems: name, sent };
  assert.deepEqual(liveProblems(p, shownName, draft(p, ["4", "4", "4"], ["Gus", "Hank", "Ivy"])), [], "player 2 renamed: it goes");
  assert.deepEqual(liveProblems(p, shownName, draft(p, ["4", "4", "4"], ["Gary", "Hal", "Ivy"])), name, "player 1 renamed: it stays");
  assert.deepEqual(liveProblems(p, shownName, draft(p, ["4", "4", "4"], ["Gus", "Hal", "Ian"])), name, "player 3 renamed: it stays");
  assert.deepEqual(liveProblems(p, shownName, draft(p, ["4", "5", "4"])), name, "player 2's SL changed, not the name: it stays");

  const sl: TeamSignupProblem[] = [{ field: "player-2-sl", message: "Hal's SL doesn't match the league's" }];
  const shownSl = { problems: sl, sent };
  assert.deepEqual(liveProblems(p, shownSl, draft(p, ["4", "5", "4"])), [], "player 2's SL changed: it goes");
  assert.deepEqual(liveProblems(p, shownSl, draft(p, ["5", "4", "4"])), sl, "player 1's SL changed: it stays");
  assert.deepEqual(liveProblems(p, shownSl, draft(p, ["4", "4", "5"])), sl, "player 3's SL changed: it stays");
  assert.deepEqual(liveProblems(p, shownSl, draft(p, ["4", "4", "4"], ["Gus", "Hank", "Ivy"])), sl, "player 2's name changed, not the SL: it stays");

  const total: TeamSignupProblem[] = [{ field: "slTotal", message: "Combined skill level is 12. The cap is 11" }];
  const shownTotal = { problems: total, sent };
  assert.deepEqual(liveProblems(p, shownTotal, draft(p, ["4", "4", "3"])), [], "any SL changed: the total's line goes");
  assert.deepEqual(liveProblems(p, shownTotal, draft(p, ["4", "4", "4"], ["Gus", "Hank", "Ivy"])), total, "a name changed: it stays");
});

test("minor 5: the form shows liveProblems of what the last send found, with the form as sent", () => {
  const v = read("components/live/team-join-form.tsx");
  assert.ok(v.includes("const problems = liveProblems(page, shown, draft);"));
  assert.ok(v.includes("setShown({ problems: result.problems, sent });"));
  assert.doesNotMatch(v, /setProblems\(/);
});
