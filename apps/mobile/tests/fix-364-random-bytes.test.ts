// PR 364 fix: the payment key's random source (lib/venue/random-bytes.ts, wired in
// lib/venue/use-pos.ts). A phone reads expo-crypto, the web build the browser's crypto, and
// there is no Math.random path.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { newCheckoutKey } from "../lib/venue/checkout.ts";
import { NO_RANDOM_SOURCE, pickRandomSource, secureRandomBytes, type FillRandom } from "../lib/venue/random-bytes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(join(here, rel), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** A stand-in for expo-crypto that counts its calls and fills from Node's secure random. */
function countingSource() {
  const source = {
    calls: 0,
    getRandomValues<T extends Uint8Array>(bytes: T): T {
      source.calls++;
      return webcrypto.getRandomValues(bytes);
    },
  };
  return source;
}

const zeros: FillRandom = { getRandomValues: (b) => b };
const constant: FillRandom = { getRandomValues: (b) => (b.fill(7), b) };

test("R1 a phone reads expo-crypto, not the global crypto", () => {
  const expo = countingSource();
  const web = countingSource();
  for (const os of ["ios", "android"]) secureRandomBytes(16, { os, expo, web });
  assert.equal(expo.calls, 2);
  assert.equal(web.calls, 0, "RN 0.88 and Expo 58 have no global getRandomValues to rely on");
});

test("R2 the web build reads the browser's crypto", () => {
  const expo = countingSource();
  const web = countingSource();
  secureRandomBytes(16, { os: "web", expo, web });
  assert.equal(web.calls, 1);
  assert.equal(expo.calls, 0);
});

test("R3 no source throws instead of making a weak key, even with Math.random there", () => {
  for (const sources of [
    { os: "ios" },
    { os: "android", expo: null, web: webcrypto as unknown as FillRandom },
    { os: "ios", expo: {} },
    { os: "web" },
    { os: "web", web: {}, expo: countingSource() },
  ]) {
    assert.throws(() => pickRandomSource(sources), { message: NO_RANDOM_SOURCE });
    assert.throws(() => secureRandomBytes(16, sources), { message: NO_RANDOM_SOURCE });
  }
});

test("R4 a source that leaves the bytes unfilled is refused", () => {
  assert.throws(() => secureRandomBytes(16, { os: "ios", expo: zeros }), { message: NO_RANDOM_SOURCE });
  assert.throws(() => secureRandomBytes(16, { os: "web", web: zeros }), { message: NO_RANDOM_SOURCE });
});

/** Fails unless 2,000 draws of 16 bytes are each mixed, all different and spread over 0-255. */
function assertRandomLooking(label: string, draw: () => Uint8Array) {
  const seen = new Set<string>();
  const counts = new Array<number>(256).fill(0);
  for (let i = 0; i < 2000; i++) {
    const b = draw();
    assert.equal(b.length, 16);
    assert.ok(new Set(b).size > 1, `${label}: one draw is not all one value`);
    seen.add(Buffer.from(b).toString("hex"));
    for (const x of b) counts[x]++;
  }
  assert.equal(seen.size, 2000, `${label}: every draw differs`);
  // 32,000 bytes over 256 values: about 125 each. Every value shows up, none more than 3x.
  assert.ok(counts.every((c) => c > 0 && c < 375), `${label}: bytes spread over 0-255`);
}

test("R5 the bytes are not constant: 2,000 draws of 16 bytes, from each platform's path", () => {
  for (const os of ["ios", "android", "web"]) {
    const sources = { os, expo: countingSource(), web: countingSource() };
    assertRandomLooking(os, () => secureRandomBytes(16, sources));
  }
});

test("R6 R5's check fails on a constant source and on a counter", () => {
  assert.throws(() => assertRandomLooking("constant", () => secureRandomBytes(16, { os: "ios", expo: constant })));
  let i = 0;
  const counter: FillRandom = { getRandomValues: (b) => (b.fill(i++ % 256), b) };
  assert.throws(() => assertRandomLooking("counter", () => secureRandomBytes(16, { os: "ios", expo: counter })));
});

test("R7 no two payment keys collide over 20,000 draws", () => {
  const sources = { os: "android", expo: countingSource() };
  const keys = new Set<string>();
  for (let i = 0; i < 20_000; i++) keys.add(newCheckoutKey((n) => secureRandomBytes(n, sources)));
  assert.equal(keys.size, 20_000);
});

test("R8 use-pos.ts wires phoneRandomBytes to secureRandomBytes with expo-crypto, Platform.OS and globalThis.crypto", () => {
  const src = noComments(read("lib/venue/use-pos.ts"));
  assert.match(src, /import \* as ExpoCrypto from "expo-crypto"/);
  assert.match(src, /import \{[^}]*\bPlatform\b[^}]*\} from "react-native"/);
  assert.match(src, /import \{[^}]*\bsecureRandomBytes\b[^}]*\} from "\.\/random-bytes\.ts"/);
  const body = src.slice(src.indexOf("export function phoneRandomBytes"));
  assert.match(body, /^export function phoneRandomBytes\(n: number\): Uint8Array \{\s*return secureRandomBytes\(n, \{ os: Platform\.OS, expo: ExpoCrypto, web: globalThis\.crypto \}\);\s*\}/);
  const checkout = noComments(read("app/venue/[venueId]/tab/[tabId]/checkout.tsx"));
  assert.match(checkout, /newCheckoutKey\(phoneRandomBytes\)/, "the checkout screen's key comes from phoneRandomBytes");
});

test("R9 no Math.random path for payment keys", () => {
  for (const rel of ["lib/venue/use-pos.ts", "lib/venue/random-bytes.ts", "lib/venue/checkout.ts", "lib/venue/checkout-flow.ts", "app/venue/[venueId]/tab/[tabId]/checkout.tsx"]) {
    assert.doesNotMatch(noComments(read(rel)), /Math\.random/, `${rel} has no Math.random`);
  }
});

test("R10 expo-crypto is pinned to the Expo SDK's listed version", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
  const sdk = JSON.parse(readFileSync(join(here, "../../node_modules/expo/bundledNativeModules.json"), "utf8")) as Record<string, string>;
  assert.equal(pkg.dependencies["expo-crypto"], sdk["expo-crypto"]);
});
