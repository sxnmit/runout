import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Director screens have a tab bar fixed over the foot of the page. A confirm
// card opened near the bottom, or a button reached with Tab, must scroll into
// view above it, not under it (UI QA on #131 and #250). The page's
// scroll-padding-bottom does that for both scrollIntoView and focus, so it has
// to be at least the bar's height, and both must change together.

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `no ${selector} rule in globals.css`);
  return m[1];
}

const px = (value: string) => [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].reduce((sum, m) => sum + Number(m[1]), 0);

test("the page keeps the tab bar's height clear when it scrolls something into view", () => {
  const bar = rule(".tabs").match(/(?:^|;|\n)\s*height:\s*([^;]+);/);
  assert.ok(bar, ".tabs has no height");
  const pad = rule("html:has(.tabs)").match(/scroll-padding-bottom:\s*([^;]+);/);
  assert.ok(pad, "html:has(.tabs) sets no scroll-padding-bottom");
  assert.ok(px(pad[1]) > px(bar[1]), `scroll-padding-bottom (${pad[1]}) must be more than the bar's height (${bar[1]})`);
  // On a phone with a home bar the bar grows by the safe area, so the padding must too.
  assert.match(bar[1], /env\(safe-area-inset-bottom\)/);
  assert.match(pad[1], /env\(safe-area-inset-bottom\)/);
});

test("confirm cards scroll themselves into view as they open", () => {
  const actions = readFileSync(new URL("../components/event-actions.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(actions, /export function showQuestion[\s\S]*?scrollIntoView\(\{ block: "nearest" \}\)/);
  // The event's own cards and the start page's row confirm both use it.
  assert.match(actions, /function ConfirmCard[\s\S]*?useEffect\(\(\) => showQuestion\(box\.current, title\.current\), \[\]\)/);
  assert.match(page, /function RemoveRow[\s\S]*?useEffect\(\(\) => showQuestion\(box\.current, title\.current\), \[\]\)/);
});
