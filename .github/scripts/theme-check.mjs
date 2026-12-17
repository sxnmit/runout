// Runout has one theme: dark. This check keeps it that way (docs/design/theme.md).
//   1. Colours live only in the token file (packages/ui/src/theme.css). UI code uses var(--token).
//   2. No light-theme variant: no light media query, no data-theme="light", no .light class, no "light" theme value.
// Run: node .github/scripts/theme-check.mjs   (the test file runs it in the local gate)
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const TOKEN_FILE = "packages/ui/src/theme.css";
export const ROOTS = ["apps", "packages/ui/src"];

const EXTS = new Set([".css", ".ts", ".tsx", ".js", ".jsx", ".mjs"]);
const SKIP_DIRS = new Set([
  "node_modules", ".next", ".turbo", ".expo", "dist", "build", "out", "coverage",
  "e2e", "tests", "test", "__tests__", "scripts", "public",
]);
const SKIP_FILES = /(\.test\.|\.spec\.|eslint\.config|next\.config|playwright\.config|\.d\.ts$)/;

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/g;
const NAMED =
  "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|navy|teal|maroon|olive|lime|aqua|fuchsia|cyan|magenta|gold|brown";
const NAMED_IN_VALUE = new RegExp(`\\b(?:${NAMED})\\b`);
const NAMED_EXACT = new RegExp(`^(?:${NAMED})$`, "i");
const STRINGS = /(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g;
// A light variant is any light value or any switch between looks by the device's setting (one theme needs neither).
const LIGHT = [
  /prefers-color-scheme/,
  /\buseColorScheme\(/,
  /data-theme\s*=\s*\\?["']?light/,
  /color-scheme\s*:\s*[^;]*\blight\b/,
  /colorScheme\s*:\s*["'][^"']*\blight\b/,
  /\.(?:theme-)?light(?![\w-])/,
  /(?:===?|!==?)\s*["'`]light["'`]/,
  /["'`]light["'`]\s*\|/,
  /\|\s*["'`]light["'`]/,
  /\b(?:const|let|var)\s+light\w*\s*[:=]/,
];

/** Blanks out comments, keeping every newline so line numbers stay right. */
export function stripComments(text, isCss) {
  const keepLines = (m) => m.replace(/[^\n]/g, " ");
  let out = text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
  if (!isCss) out = out.replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, pre) => pre + keepLines(m.slice(pre.length)));
  return out;
}

/** Every theme problem in one file's text: { line, kind, text }. Token file may hold colours, never a light variant. */
export function scanText(path, text) {
  const isCss = extname(path) === ".css";
  const isTokenFile = path === TOKEN_FILE;
  const src = stripComments(text, isCss).split("\n");
  const raw = text.split("\n");
  const found = [];
  src.forEach((line, i) => {
    const add = (kind) => found.push({ file: path, line: i + 1, kind, text: raw[i].trim() });
    if (LIGHT.some((re) => re.test(line))) add("light-variant");
    if (isTokenFile) return;
    if (isCss) {
      const values = [...line.matchAll(/(?:^|[;{\s])(--)?[a-z-]+\s*:\s*([^;{}]+)/g)].map((m) => m[2]);
      if (HEX.test(line) || FUNC.test(line) || values.some((v) => NAMED_IN_VALUE.test(v))) add("raw-colour");
      HEX.lastIndex = 0;
      FUNC.lastIndex = 0;
    } else {
      const strings = [...line.matchAll(STRINGS)].map((m) => m[0].slice(1, -1));
      const hit = strings.some((s) => {
        const bad = HEX.test(s) || FUNC.test(s) || NAMED_EXACT.test(s.trim());
        HEX.lastIndex = 0;
        FUNC.lastIndex = 0;
        return bad;
      });
      if (hit) add("raw-colour");
    }
  });
  return found;
}

/** UI source files under ROOTS, as repo-relative paths with forward slashes. */
export function uiFiles(repoRoot) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") && entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (EXTS.has(extname(entry.name)) && !SKIP_FILES.test(entry.name)) {
        files.push(relative(repoRoot, full).split(sep).join("/"));
      }
    }
  };
  for (const root of ROOTS) walk(join(repoRoot, root));
  return files.sort();
}

export function scanRepo(repoRoot) {
  return uiFiles(repoRoot).flatMap((f) => scanText(f, readFileSync(join(repoRoot, f), "utf8")));
}

// Existing problems, matched by file + kind + the line's trimmed text. Each one is fixed by a dark-theme build
// slice (docs/design/theme.md, "Slices"), which deletes its line here in the same pull request. Adding to this
// list needs the Designer's or Reviewer's OK in the pull request; an entry that no longer matches fails the check.
export const ALLOWLIST = [
  // Light default, dark only by device setting or the toggle. Slice 1 makes dark the only :root block.
  { file: "packages/ui/src/theme.css", kind: "light-variant", text: "color-scheme: light;" },
  { file: "packages/ui/src/theme.css", kind: "light-variant", text: "@media (prefers-color-scheme: dark) {" },
  { file: "packages/ui/src/theme.css", kind: "light-variant", text: ':root:not([data-theme="light"]) {' },
  // The light/dark/auto toggle. Slice 1 removes it and its buttons.
  { file: "packages/ui/src/theme-toggle.tsx", kind: "light-variant", text: 'type Theme = "auto" | "light" | "dark";' },
  { file: "packages/ui/src/theme-toggle.tsx", kind: "light-variant", text: 'return saved === "light" || saved === "dark" ? saved : "auto";' },
  // Browser bar colours per device setting. Slice 1 sets one dark value from the tokens.
  { file: "apps/events/app/layout.tsx", kind: "light-variant", text: '{ media: "(prefers-color-scheme: light)", color: "#F6F7F9" },' },
  { file: "apps/events/app/layout.tsx", kind: "raw-colour", text: '{ media: "(prefers-color-scheme: light)", color: "#F6F7F9" },' },
  { file: "apps/events/app/layout.tsx", kind: "light-variant", text: '{ media: "(prefers-color-scheme: dark)", color: "#0C0E12" },' },
  { file: "apps/events/app/layout.tsx", kind: "raw-colour", text: '{ media: "(prefers-color-scheme: dark)", color: "#0C0E12" },' },
  { file: "apps/venue/app/layout.tsx", kind: "light-variant", text: '{ media: "(prefers-color-scheme: light)", color: "#F6F7F9" },' },
  { file: "apps/venue/app/layout.tsx", kind: "raw-colour", text: '{ media: "(prefers-color-scheme: light)", color: "#F6F7F9" },' },
  { file: "apps/venue/app/layout.tsx", kind: "light-variant", text: '{ media: "(prefers-color-scheme: dark)", color: "#0C0E12" },' },
  { file: "apps/venue/app/layout.tsx", kind: "raw-colour", text: '{ media: "(prefers-color-scheme: dark)", color: "#0C0E12" },' },
  // Installed-app colours, light. Slice 1 makes them the dark ground.
  { file: "apps/events/app/manifest.ts", kind: "raw-colour", text: 'background_color: "#F6F7F9",' },
  { file: "apps/events/app/manifest.ts", kind: "raw-colour", text: 'theme_color: "#F6F7F9",' },
  // Draw card shadow and card-back lattice. Slice 4 (draw cards) moves them to tokens.
  { file: "apps/events/app/globals.css", kind: "raw-colour", text: "box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);" },
  { file: "apps/events/app/globals.css", kind: "raw-colour", text: "repeating-linear-gradient(45deg, rgb(255 255 255 / 0.16) 0 1px, transparent 1px 9px)," },
  { file: "apps/events/app/globals.css", kind: "raw-colour", text: "repeating-linear-gradient(-45deg, rgb(255 255 255 / 0.16) 0 1px, transparent 1px 9px);" },
  { file: "apps/events/app/globals.css", kind: "raw-colour", text: "box-shadow: inset 0 0 0 3px var(--accent), inset 0 0 0 4px rgb(255 255 255 / 0.35);" },
  // The Expo app picks light or dark by the phone's setting. Slice 7 keeps dark only.
  { file: "apps/mobile/App.tsx", kind: "light-variant", text: 'const theme = useColorScheme() === "dark" ? dark : light;' },
  // The Expo app's copy of the theme (React Native can't read CSS variables), with a light set. Slice 7 keeps
  // only the dark set and adds a test that it matches theme.css; until then these lines stay as they are.
  ...[
    "export const light: Theme = {",
    'ground: "#f6f7f9",',
    'card: "#ffffff",',
    'line: "#e3e6eb",',
    'ink: "#0e1116",',
    'muted: "#5b6472",',
    'accent: "#2f5bff",',
    'accentInk: "#ffffff",',
    'ok: "#067647",',
    'balls: ["#f2b705", "#2f5bff", "#d92d20", "#6941c6", "#e8590c"],',
    'ground: "#0c0e12",',
    'card: "#151922",',
    'line: "#272d38",',
    'ink: "#eef1f6",',
    'muted: "#9aa4b2",',
    'accent: "#7c97ff",',
    'accentInk: "#0c0e12",',
    'ok: "#6ce9a6",',
    'balls: ["#f2b705", "#7c97ff", "#f97066", "#a78bfa", "#e8590c"],',
  ].map((text) => ({ file: "apps/mobile/lib/theme.ts", kind: text.startsWith("export const light") ? "light-variant" : "raw-colour", text })),
];

const key = (f) => `${f.file}|${f.kind}|${f.text}`;

/** { problems: findings not on the allowlist, stale: allowlist entries that match nothing } */
export function check(repoRoot, allowlist = ALLOWLIST) {
  const findings = scanRepo(repoRoot);
  const allowed = new Set(allowlist.map(key));
  const seen = new Set(findings.map(key));
  return {
    findings,
    problems: findings.filter((f) => !allowed.has(key(f))),
    stale: allowlist.filter((a) => !seen.has(key(a))),
  };
}

export function report({ problems, stale }) {
  const lines = [];
  for (const p of problems) {
    const why = p.kind === "light-variant"
      ? "adds a light-theme variant; Runout has one dark theme"
      : `raw colour outside ${TOKEN_FILE}; use a var(--token) from it`;
    lines.push(`${p.file}:${p.line}: ${why}\n    ${p.text}`);
  }
  for (const s of stale) lines.push(`allowlist entry no longer matches, delete it from theme-check.mjs: ${s.file}: ${s.text}`);
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const result = check(root);
  if (result.problems.length || result.stale.length) {
    console.error(report(result));
    console.error("\nTheme check failed. See docs/design/theme.md.");
    process.exit(1);
  }
  console.log(`Theme check passed: ${uiFiles(root).length} UI files, ${result.findings.length} allowlisted findings left to fix.`);
}
