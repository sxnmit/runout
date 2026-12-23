// cn() must know the kit's own type sizes and corners. Stock tailwind-merge reads text-body
// as a colour, so "text-foreground text-body" dropped the colour and every kit Text had none,
// and "text-small text-primary" dropped a Button label's size (Reviewer, PR 340).
import assert from "node:assert/strict";
import test from "node:test";
import resolveConfig from "tailwindcss/resolveConfig.js";
import { TYPE_STEPS } from "@runout/ui/kit";
import config from "../tailwind.config.ts";
import { cn, KIT_RADII } from "../lib/utils.ts";

const theme = resolveConfig(config).theme as unknown as {
  colors: Record<string, string | Record<string, string>>;
  fontSize: Record<string, unknown>;
  borderRadius: Record<string, string>;
};
const colours = Object.entries(theme.colors).flatMap(([k, v]) =>
  typeof v === "string" ? [k] : Object.keys(v).map((s) => (s === "DEFAULT" ? k : `${k}-${s}`)),
);

test("the kit Text's own classes survive: colour and size together", () => {
  assert.equal(cn("text-foreground text-body"), "text-foreground text-body");
  assert.equal(cn("text-foreground text-small font-semibold", "text-primary-foreground"), "text-small font-semibold text-primary-foreground");
  assert.equal(cn("text-foreground text-body", "text-muted-foreground text-caption"), "text-muted-foreground text-caption");
});

test("every kit colour keeps every kit size, in either order", () => {
  const lost: string[] = [];
  for (const size of TYPE_STEPS) {
    for (const colour of colours) {
      for (const pair of [`text-${colour} text-${size}`, `text-${size} text-${colour}`]) {
        if (cn(pair) !== pair) lost.push(`${pair} -> ${cn(pair)}`);
      }
    }
  }
  assert.deepEqual(lost, []);
});

test("a later size replaces an earlier one, and a later colour an earlier one", () => {
  assert.equal(cn("text-body", "text-title"), "text-title");
  assert.equal(cn("text-caption text-foreground", "text-display"), "text-foreground text-display");
  assert.equal(cn("text-foreground", "text-primary"), "text-primary");
});

test("the kit's corners replace each other", () => {
  assert.equal(cn("rounded-control", "rounded-box"), "rounded-box");
  assert.equal(cn("rounded-box", "rounded-full"), "rounded-full");
  assert.equal(cn("rounded-t-control", "rounded-t-box"), "rounded-t-box");
  assert.equal(cn("rounded-control", "rounded-t-box"), "rounded-control rounded-t-box");
});

test("cn() knows exactly the kit's sizes and corners", () => {
  assert.deepEqual(Object.keys(theme.fontSize).sort(), [...TYPE_STEPS].sort());
  assert.deepEqual(
    Object.keys(theme.borderRadius).filter((k) => k !== "none" && k !== "full").sort(),
    [...KIT_RADII].sort(),
  );
});
