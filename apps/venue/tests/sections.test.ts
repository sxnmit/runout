import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { SECTIONS, isCurrent } from "../lib/sections.ts";

const all = SECTIONS.flatMap((s) => [s, ...(s.children ?? [])]);

test("every link in the nav has a page", () => {
  for (const { href } of all) {
    const page = new URL(`../app${href}/page.tsx`, import.meta.url);
    assert.ok(existsSync(page), `no page for ${href}`);
  }
});

test("a section stays current on its sub-pages, and only there", () => {
  assert.equal(isCurrent("/admin", "/admin"), true);
  assert.equal(isCurrent("/admin", "/admin/rates"), true);
  assert.equal(isCurrent("/admin", "/administer"), false);
  assert.equal(isCurrent("/floor", "/tabs"), false);
});
