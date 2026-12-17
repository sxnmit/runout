import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWLIST, TOKEN_FILE, check, report, scanText, stripComments, uiFiles } from "./theme-check.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const kinds = (path, text) => scanText(path, text).map((f) => `${f.line}:${f.kind}`);

test("the repo has no raw colours outside the token file and no light-theme variants (one dark theme)", () => {
  const result = check(root);
  assert.equal(result.problems.length, 0, `\n${report({ problems: result.problems, stale: [] })}`);
});

test("every allowlist entry still matches a line, so fixed lines leave the list", () => {
  const result = check(root);
  assert.equal(result.stale.length, 0, `\n${report({ problems: [], stale: result.stale })}`);
});

test("the scan covers the web apps, the Expo app and the shared UI package, not tests", () => {
  const files = uiFiles(root);
  assert.ok(files.includes(TOKEN_FILE));
  assert.ok(files.includes("apps/events/app/globals.css"));
  assert.ok(files.some((f) => f.startsWith("apps/events/components/")));
  assert.ok(files.some((f) => f.startsWith("apps/mobile/")));
  assert.ok(!files.some((f) => /\.test\.|\/e2e\/|\/tests\//.test(f)));
});

test("allowlist entries are unique and point at UI files", () => {
  const keys = ALLOWLIST.map((a) => `${a.file}|${a.kind}|${a.text}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const a of ALLOWLIST) assert.ok(["raw-colour", "light-variant"].includes(a.kind), a.kind);
});

test("CSS: hex, rgb, hsl and named colours are caught; var(--token) and white-space are not", () => {
  const css = [
    ".a { color: #fff; }",
    ".b { background: rgb(0 0 0 / 0.5); }",
    ".c { border-color: hsl(200 50% 50%); }",
    ".d { color: white; }",
    ".e { color: var(--ink); white-space: nowrap; }",
    ".f { --mine: #123456; }",
  ].join("\n");
  assert.deepEqual(kinds("apps/events/app/x.css", css), ["1:raw-colour", "2:raw-colour", "3:raw-colour", "4:raw-colour", "6:raw-colour"]);
});

test("the token file may hold colours but never a light variant", () => {
  assert.deepEqual(kinds(TOKEN_FILE, ":root { --ink: #eef1f6; }"), []);
  assert.deepEqual(kinds(TOKEN_FILE, ':root[data-theme="light"] { --ink: #000000; }'), ["1:light-variant"]);
});

test("TS/TSX: colours inside strings are caught; issue numbers in comments and plain text are not", () => {
  const tsx = [
    "// fixes #137 and #250",
    "/* see #261 */",
    'const s = { color: "#0C0E12" };',
    "const t = `1px solid rgba(0,0,0,.1)`;",
    'const u = { color: "white" };',
    'const label = "Table #3";',
    'const v = { color: "var(--accent)" };',
  ].join("\n");
  assert.deepEqual(kinds("apps/events/components/x.tsx", tsx), ["3:raw-colour", "4:raw-colour", "5:raw-colour"]);
});

test("light variants are caught in CSS and TS, a light status bar on the dark theme is not", () => {
  assert.deepEqual(kinds("apps/events/app/x.css", "@media (prefers-color-scheme: light) { .a { color: var(--ink); } }"), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/events/app/x.css", ".tv.light .row { color: var(--ink); }"), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/events/app/x.css", "html { color-scheme: light dark; }"), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/events/components/x.tsx", 'if (theme === "light") paint();'), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/events/components/x.tsx", 'type Look = "dark" | "light";'), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/mobile/x.ts", "export const lightTheme = {};"), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/mobile/x.tsx", 'const s = useColorScheme();'), ["1:light-variant"]);
  assert.deepEqual(kinds("apps/mobile/x.tsx", '<StatusBar style="light" />'), []);
  assert.deepEqual(kinds("apps/events/app/x.css", ".lightbox { color: var(--ink); }"), []);
});

test("comments are blanked without moving line numbers, and URLs survive", () => {
  const out = stripComments('a /* x\ny */ b\nconst u = "https://x.dev"; // #fff', false);
  assert.equal(out.split("\n").length, 3);
  assert.match(out, /https:\/\/x\.dev/);
  assert.doesNotMatch(out, /#fff/);
});

// WCAG 2.x contrast of the dark token pairs the mockups use. 4.5 for text, 3 for large text and control edges.
test("dark theme token pairs meet WCAG AA contrast", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL(`../../${TOKEN_FILE}`, import.meta.url), "utf8");
  const block = (sel) => css.slice(css.indexOf(sel)).split("}")[0];
  const tokens = {};
  for (const part of [block(":root {"), block(':root[data-theme="dark"] {')]) {
    for (const m of part.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) tokens[m[1]] = m[2];
  }
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(tokens[a]), lum(tokens[b])];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const pairs = [
    ["ink", "ground", 4.5], ["ink", "card", 4.5], ["ink", "raised", 4.5],
    ["muted", "ground", 4.5], ["muted", "card", 4.5], ["muted", "raised", 4.5],
    ["accent", "ground", 4.5], ["accent", "card", 4.5], ["accent-ink", "accent", 4.5], ["accent", "accent-soft", 4.5],
    ["edge", "card", 3], ["edge", "ground", 3], ["ball-ink", "ball-face", 4.5], ["ball-ring", "card", 3], ["ball-ring", "raised", 3],
    ["amber", "amber-soft", 4.5], ["amber", "card", 4.5],
  ];
  const low = pairs.filter(([a, b, bar]) => !(tokens[a] && tokens[b]) || ratio(a, b) < bar).map(([a, b, bar]) => `${a} on ${b} under ${bar}`);
  assert.deepEqual(low, []);
});

// Light is still the default until slice 1, so tokens with a light value in :root must hold up there too.
test("light :root amber pairs meet WCAG AA contrast", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL(`../../${TOKEN_FILE}`, import.meta.url), "utf8");
  const root = css.slice(css.indexOf(":root {")).split("}")[0];
  const tokens = {};
  for (const m of root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) tokens[m[1]] = m[2];
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(tokens[a]), lum(tokens[b])];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const pairs = [["amber", "amber-soft", 4.5], ["amber", "card", 4.5], ["ink", "amber-soft", 4.5], ["muted", "amber-soft", 4.5]];
  const low = pairs.filter(([a, b, bar]) => !(tokens[a] && tokens[b]) || ratio(a, b) < bar).map(([a, b, bar]) => `${a} on ${b} under ${bar}`);
  assert.deepEqual(low, []);
});
