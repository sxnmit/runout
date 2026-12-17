import { test } from "node:test";
import assert from "node:assert/strict";
import { SCREEN_HEADING, STATE_BANNER, focusTarget, focusWhatChanged } from "../lib/focus-change.ts";

// After a confirm goes through (cancel, end early, finish, reopen) the button
// that was pressed is gone. Focus must go to the banner that says what
// happened, or to the heading when the change leaves no banner, never stay on
// the page root (UI QA on #131 and #250).

type El = { name: string; focused: boolean; focus: () => void };
const el = (name: string): El => {
  const e: El = { name, focused: false, focus: () => void (e.focused = true) };
  return e;
};

function page(marked: Record<string, El>) {
  return {
    querySelector: (selector: string) => {
      const m = selector.match(/^\[data-focus="([^"]+)"\]$/);
      assert.ok(m, `unexpected selector ${selector}`);
      return marked[m[1]] ?? null;
    },
  };
}

test("the state banner wins over the heading", () => {
  const banner = el("banner");
  const heading = el("heading");
  assert.equal(focusTarget(page({ [STATE_BANNER]: banner, [SCREEN_HEADING]: heading })), banner);
});

test("with no banner (a reopen), the heading takes it", () => {
  const heading = el("heading");
  assert.equal(focusTarget(page({ [SCREEN_HEADING]: heading })), heading);
});

test("nothing to focus is not an error", () => {
  assert.equal(focusTarget(page({})), null);
  assert.doesNotThrow(() => focusWhatChanged(page({}), (fn) => fn()));
});

test("focus moves only after the next frame, once the change is drawn", () => {
  const banner = el("banner");
  const frames: (() => void)[] = [];
  focusWhatChanged(page({ [STATE_BANNER]: banner }), (fn) => frames.push(fn));
  assert.equal(banner.focused, false);
  assert.equal(frames.length, 1);
  frames[0]();
  assert.equal(banner.focused, true);
});

test("the director screens mark their banners and headings", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const ui = read("../components/ui.tsx");
  const actions = read("../components/event-actions.tsx");
  const team = read("../components/team-director.tsx");
  // Ended early and the winner's banner, the cancelled banner, both director headings.
  assert.equal(ui.match(/data-focus=\{STATE_BANNER\}/g)?.length, 2);
  assert.match(ui, /<h1 className="title" tabIndex=\{-1\} data-focus=\{SCREEN_HEADING\}>/);
  assert.match(actions, /function CancelledBanner[\s\S]*?tabIndex=\{-1\} data-focus=\{STATE_BANNER\}/);
  assert.match(team, /<h1 className="title" tabIndex=\{-1\} data-focus=\{SCREEN_HEADING\}>/);
  // Every confirm that goes through hands focus on.
  for (const call of ["onCancel(reason)", "onEndEarly(reason)", "pickWinner && onFinish(pickWinner, pickRunnerUp, reason)"]) {
    assert.ok(actions.includes(`if (${call}) done();`), call);
  }
  assert.equal(actions.match(/reopenAndFocus\(onReopen\)/g)?.length, 2);
});
