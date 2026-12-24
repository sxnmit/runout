// The phone app's Tailwind config is the design kit, and screens only use kit colours, so a
// misspelled or stock colour class (which Tailwind drops without a word) fails here.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import resolveConfig from "tailwindcss/resolveConfig.js";
import { readKit } from "@runout/ui/tailwind";
import config from "../tailwind.config.ts";

const kit = readKit();
const theme = resolveConfig(config).theme as unknown as {
  colors: Record<string, string | Record<string, string>>;
  fontSize: Record<string, unknown>;
  spacing: Record<string, string>;
  borderRadius: Record<string, string>;
};

test("the config's colours, sizes and corners are the kit's", () => {
  assert.equal(theme.colors.background, kit.color.ground);
  assert.equal((theme.colors.primary as Record<string, string>).DEFAULT, kit.color.accent);
  assert.equal(theme.colors.input, kit.color.edge);
  assert.deepEqual(Object.keys(theme.fontSize).sort(), ["body", "caption", "display", "small", "subhead", "title"]);
  assert.equal(theme.borderRadius.control, `${kit.radius.control}px`);
});

test("Tailwind's spacing steps 1, 2, 3, 4, 6 and 8 are the kit's 4 to 32 px", () => {
  const rem = (v: string) => (v.endsWith("rem") ? parseFloat(v) * 16 : parseFloat(v));
  assert.deepEqual(["1", "2", "3", "4", "6", "8"].map((k) => rem(theme.spacing[k])), kit.space);
});

const colourNames = new Set(
  Object.entries(theme.colors).flatMap(([k, v]) => (typeof v === "string" ? [k] : Object.keys(v).map((s) => (s === "DEFAULT" ? k : `${k}-${s}`)))),
);
const NOT_COLOUR: Record<string, Set<string>> = {
  text: new Set(["center", "left", "right", "justify", ...Object.keys(theme.fontSize)]),
  border: new Set(["t", "b", "l", "r", "x", "y", "0", "2", "4", "8", "solid", "dashed"]),
  bg: new Set([]),
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

test("every colour class in the screens and components names a kit colour", () => {
  const here = join(dirname(fileURLToPath(import.meta.url)), "..") + "/";
  const unknown: string[] = [];
  for (const file of [...files(join(here, "app")), ...files(join(here, "components"))]) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?<![\w-])(?:[a-z-]+:)*(bg|text|border|ring)-([a-z][a-z0-9-]*)(?:\/\d+)?(?![\w-])/g)) {
      const [whole, kind, name] = m;
      if (NOT_COLOUR[kind]?.has(name) || colourNames.has(name)) continue;
      if (kind === "ring" && /^(offset-)?\d+$|^offset-background$/.test(name)) continue;
      unknown.push(`${file.slice(here.length)}: ${whole}`);
    }
  }
  assert.deepEqual(unknown, []);
});
