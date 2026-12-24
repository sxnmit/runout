// The wordmark's one geometry (v1 look, Dec 24): both apps draw it from wordmark.ts, it fits its
// box, the o is the pool ball, and it holds shapes only (colours come from the kit).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MARK, WORDMARK } from "../src/wordmark.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("the letters, ball and face sit inside the wordmark's box", () => {
  const nums = [...WORDMARK.letters.matchAll(/[MVH]\s*(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  for (const n of nums) assert.ok(n >= 0 && n <= WORDMARK.width, `coordinate ${n}`);
  const { cx, cy, r } = WORDMARK.ball;
  assert.ok(cx - r >= 0 && cx + r <= WORDMARK.width && cy - r >= 0 && cy + r <= WORDMARK.height);
  assert.ok(WORDMARK.face.r < r && MARK.face.r < MARK.ball.r);
  assert.equal(WORDMARK.viewBox, `0 0 ${WORDMARK.width} ${WORDMARK.height}`);
});

test("both apps draw the same wordmark, with no colour of its own", () => {
  assert.doesNotMatch(read("../src/wordmark.ts"), /#[0-9a-f]{3,6}\b/i);
  assert.match(read("../src/logo.tsx"), /WORDMARK\.letters/);
  assert.match(read("../../../apps/mobile/components/brand/wordmark.tsx"), /WORDMARK\.letters/);
});
