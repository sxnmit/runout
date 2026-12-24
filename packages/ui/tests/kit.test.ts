// The design kit read from theme.css: every token is there, the scales follow the design
// audit (D16, D20, D21, D22), and the colours pass WCAG AA on every dark surface.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contrast, darkTokens, parseKit, TYPE_STEPS } from "../src/kit.ts";
import { readKit, tailwindTheme, themeCss } from "../src/tailwind.ts";

const kit = readKit();
const c = kit.color;
const surfaces = { ground: c.ground, card: c.card, raised: c.raised };

test("the kit is the one dark theme, the Dec 24 v1 look: near-black ground, nine-ball yellow accent, felt", () => {
  // /tmp/team/design/v1-look.md (Designer, Dec 24). A light ground here means a light theme came back.
  assert.equal(c.ground, "#0a0d0c");
  assert.equal(c.card, "#131917");
  assert.equal(c.accent, "#ffc72c");
  assert.equal(c.raised, "#1b2320");
  assert.equal(c.felt, "#0f3d2e");
  assert.doesNotMatch(themeCss(), /prefers-color-scheme|data-theme/);
});

test("kit.json is the kit read from theme.css (run npm run kit in packages/ui after changing theme.css)", () => {
  const json = JSON.parse(readFileSync(new URL("../src/kit.json", import.meta.url), "utf8"));
  assert.deepEqual(json, JSON.parse(JSON.stringify(kit)));
});

test("ink, muted and the accent read on the felt, and caution never looks like the accent", () => {
  assert.ok(contrast(c.ink, c.felt) >= 4.5, "ink on felt");
  assert.ok(contrast(c.muted, c.felt) >= 4.5, "muted on felt");
  assert.ok(contrast(c.accent, c.felt) >= 4.5, "accent on felt");
  assert.notEqual(c.status.caution, c.accent);
  assert.equal(c.status.live, c.accent, "live is the accent, never red (red means delete)");
});

test("pool balls keep their true colours, eight of them", () => {
  assert.equal(c.balls.length, 8);
  assert.equal(c.balls[1], "#2f5bff");
  assert.equal(c.balls[2], "#d92d20");
});

test("six type sizes, nothing under 13px, each a clear step up (D21)", () => {
  const sizes = TYPE_STEPS.map((s) => kit.type[s].size);
  assert.equal(sizes.length, 6);
  assert.ok(sizes[0] >= 13, "smallest size under 13px");
  for (let i = 1; i < sizes.length; i++) {
    const step = sizes[i] / sizes[i - 1];
    assert.ok(step >= 1.1 && step <= 1.5, `${TYPE_STEPS[i]} is ${step.toFixed(2)}x ${TYPE_STEPS[i - 1]}`);
  }
  // Body text 1.5, headings 1.15, rounded to whole px for React Native.
  assert.deepEqual(kit.type.body, { size: 17, lineHeight: 26 });
  assert.deepEqual(kit.type.title, { size: 28, lineHeight: 32 });
});

test("spacing is 4, 8, 12, 16, 24, 32 and corners are 10 and 16 plus pills (D22)", () => {
  assert.deepEqual(kit.space, [4, 8, 12, 16, 24, 32]);
  assert.deepEqual(kit.radius, { control: 10, box: 16, pill: 999 });
});

test("text, field edges and status colours pass WCAG AA on every dark surface (D16, D20)", () => {
  const low: string[] = [];
  const need = (name: string, fg: string, bar: number) => {
    for (const [surface, bg] of Object.entries(surfaces)) {
      const r = contrast(fg, bg);
      if (r < bar) low.push(`${name} on ${surface}: ${r.toFixed(2)} < ${bar}`);
    }
  };
  need("ink", c.ink, 4.5);
  need("muted", c.muted, 4.5);
  need("accent", c.accent, 4.5);
  need("edge", c.edge, 3);
  need("ball-ring", c.ballRing, 3);
  for (const [name, v] of Object.entries(c.status)) need(`status-${name}`, v, 4.5);
  if (contrast(c.accentInk, c.accent) < 4.5) low.push("accent-ink on accent");
  if (contrast(c.ground, c.status.danger) < 4.5) low.push("ground on status-danger (destructive button text)");
  assert.deepEqual(low, []);
});

test("var() values are followed, and a missing token is named in the error", () => {
  const css = ":root {\n  --a: #112233;\n  --b: var(--a);\n}\n";
  assert.equal(darkTokens(css).get("b"), "#112233");
  assert.throws(() => parseKit(":root {\n  --ground: #000000;\n}\n"), /theme.css: --[a-z-]+ must be/);
  assert.throws(() => darkTokens(":root {\n  --a: var(--nope);\n}\n"), /--nope/);
});

test("the Tailwind preset carries the kit, with React Native Reusables' colour names", () => {
  const t = tailwindTheme(kit);
  assert.equal(t.colors.background, c.ground);
  assert.equal(t.colors.primary.DEFAULT, c.accent);
  assert.equal(t.colors.input, c.edge);
  assert.equal(t.colors.status.danger, c.status.danger);
  assert.equal(t.colors.ball["3"], c.balls[2]);
  assert.deepEqual(Object.keys(t.fontSize), [...TYPE_STEPS]);
  assert.deepEqual(t.fontSize.caption, ["13px", { lineHeight: "20px" }]);
  assert.equal(t.borderRadius.box, "16px");
  // No stock Tailwind palette: every colour is a kit colour.
  assert.equal("blue" in t.colors, false);
});

test("the kit reads the real token file, not a copy", () => {
  assert.match(themeCss(), /--type-caption: 13px;/);
});
