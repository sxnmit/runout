// The phone's secure random source for everything that grants rights or stops a repeat:
// director keys, event ids and draw seeds (@runout/domain/random's newKeyFrom and
// secureRandomFrom) and save ids (Idempotency-Key). lib/random-bytes.ts holds the logic,
// lib/random.ts wires it to expo-crypto on a phone and the browser's crypto on the web.
// React Native 0.88 and Expo 58 have no global crypto, so before this a phone threw on a new
// event's key and made save ids from Math.random.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { newKey, newKeyFrom, secureRandom, secureRandomFrom } from "@runout/domain/random";
import { NO_RANDOM_SOURCE, pickRandomSource, secureRandomBytes, uuidFrom, type FillRandom, type RandomSources } from "../lib/random-bytes.ts";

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
const phone = (expo: Partial<FillRandom> | null): RandomSources => ({ os: "ios", expo, web: webcrypto as unknown as FillRandom });
const bytesFrom = (sources: RandomSources) => (n: number) => secureRandomBytes(n, sources);

test("P1 a phone reads expo-crypto, the web build the browser's crypto", () => {
  const expo = countingSource();
  const web = countingSource();
  for (const os of ["ios", "android"]) secureRandomBytes(16, { os, expo, web });
  assert.equal(expo.calls, 2);
  assert.equal(web.calls, 0, "RN 0.88 and Expo 58 have no global getRandomValues to rely on");
  secureRandomBytes(16, { os: "web", expo, web });
  assert.equal(web.calls, 1);
  assert.equal(expo.calls, 2);
});

test("P2 with no secure source every maker throws, even with Math.random there", () => {
  for (const sources of [{ os: "ios" }, phone(null), phone({}), { os: "web" }, { os: "web", web: {}, expo: countingSource() }] as RandomSources[]) {
    assert.throws(() => pickRandomSource(sources), { message: NO_RANDOM_SOURCE });
    const bytes = bytesFrom(sources);
    assert.throws(() => newKeyFrom(bytes)(), { message: NO_RANDOM_SOURCE }, "director key");
    assert.throws(() => secureRandomFrom(bytes)(), { message: NO_RANDOM_SOURCE }, "event id and draw seed");
    assert.throws(() => uuidFrom(bytes), { message: NO_RANDOM_SOURCE }, "save id");
  }
});

test("P3 a source that leaves the bytes unfilled is refused", () => {
  assert.throws(() => newKeyFrom(bytesFrom(phone(zeros)))(), { message: NO_RANDOM_SOURCE });
  assert.throws(() => uuidFrom(bytesFrom(phone(zeros))), { message: NO_RANDOM_SOURCE });
  assert.throws(() => secureRandomBytes(16, { os: "web", web: zeros }), { message: NO_RANDOM_SOURCE });
});

/** Fails unless `n` values are all different and match `alphabet`; with `spread`, their characters are spread evenly too. */
function assertRandomLooking(label: string, make: () => string, n: number, alphabet: RegExp, spread = true) {
  const seen = new Set<string>();
  const chars = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const v = make();
    assert.match(v, alphabet, `${label}: ${v}`);
    assert.ok(new Set(v.replace(/-/g, "")).size > 2, `${label}: one value is not all one character`);
    seen.add(v);
    for (const c of v) chars.set(c, (chars.get(c) ?? 0) + 1);
  }
  assert.equal(seen.size, n, `${label}: every value differs`);
  if (!spread) return;
  const counts = [...chars.values()];
  assert.ok(Math.max(...counts) < 4 * Math.min(...counts), `${label}: characters spread out`);
}

test("P4 director keys: 36 base-36 characters, 20,000 with no repeat, on each platform's path", () => {
  for (const os of ["ios", "android", "web"]) {
    const key = newKeyFrom(bytesFrom({ os, expo: countingSource(), web: countingSource() }));
    // A key writes each byte as 2 base-36 digits, so its first digits lean low by design: no spread check.
    assertRandomLooking(`${os} key`, key, 20_000, /^[0-9a-z]{36}$/, false);
  }
});

test("P5 save ids: version 4 UUIDs, 20,000 with no repeat", () => {
  const bytes = bytesFrom(phone(countingSource()));
  assertRandomLooking("save id", () => uuidFrom(bytes), 20_000, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("P6 the draw seed source spreads over [0, 1) and uses all 4 bytes", () => {
  const rng = secureRandomFrom(bytesFrom(phone(countingSource())));
  const buckets = new Array<number>(20).fill(0);
  const seen = new Set<number>();
  for (let i = 0; i < 20_000; i++) {
    const x = rng();
    assert.ok(x >= 0 && x < 1);
    buckets[Math.floor(x * 20)]++;
    seen.add(x);
  }
  assert.ok(buckets.every((c) => c > 700 && c < 1300), `about 1,000 per bucket: ${buckets}`);
  assert.ok(seen.size > 19_900, "no repeats beyond chance");
  const fixed = (vals: number[]) => secureRandomFrom(() => Uint8Array.from(vals));
  assert.equal(fixed([0, 0, 0, 0])(), 0);
  assert.equal(fixed([255, 255, 255, 255])(), 4294967295 / 4294967296);
  assert.equal(fixed([0, 0, 0, 1])(), 1 / 4294967296, "the last byte counts");
  assert.equal(fixed([128, 0, 0, 0])(), 0.5, "the first byte counts most");
});

test("P7 the checks above fail on a constant source and on a counter", () => {
  assert.throws(() => assertRandomLooking("constant", newKeyFrom(bytesFrom(phone(constant))), 100, /^[0-9a-z]{36}$/, false));
  let i = 0;
  const counter: FillRandom = { getRandomValues: (b) => (b.fill(i++ % 256), b) };
  assert.throws(() => assertRandomLooking("counter", () => uuidFrom(bytesFrom(phone(counter))), 1000, /./));
});

test("P8 the global-crypto exports keep their shapes for the web app and the server", () => {
  assert.match(newKey(), /^[0-9a-z]{36}$/);
  const x = secureRandom();
  assert.ok(x >= 0 && x < 1);
});

test("P9 lib/random.ts wires every maker to secureRandomBytes with expo-crypto, Platform.OS and globalThis.crypto", () => {
  const src = noComments(read("lib/random.ts"));
  assert.match(src, /import \* as ExpoCrypto from "expo-crypto"/);
  assert.match(src, /import \{[^}]*\bPlatform\b[^}]*\} from "react-native"/);
  assert.match(src, /return secureRandomBytes\(n, \{ os: Platform\.OS, expo: ExpoCrypto, web: globalThis\.crypto \}\);/);
  assert.match(src, /export const secureRandom = secureRandomFrom\(deviceRandomBytes\);/);
  assert.match(src, /export const newKey = newKeyFrom\(deviceRandomBytes\);/);
  assert.match(src, /return uuidFrom\(deviceRandomBytes\);/);
  assert.match(noComments(read("lib/director/device.ts")), /import \{ newSaveId \} from "\.\.\/random\.ts";/);
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "node_modules" ? [] : sourceFiles(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

test("P10 no Math.random, global crypto or domain random import in the app's own code outside lib/random.ts", () => {
  const found: string[] = [];
  for (const file of ["app", "components", "lib"].flatMap((d) => sourceFiles(join(here, d)))) {
    const rel = relative(here, file);
    const src = noComments(readFileSync(file, "utf8"));
    if (/Math\.random/.test(src)) found.push(`${rel}: Math.random`);
    if (/\bcrypto\.(getRandomValues|randomUUID)\b/.test(src)) found.push(`${rel}: global crypto (missing on a phone)`);
    if (rel !== join("lib", "random.ts") && /from "@runout\/domain\/random"/.test(src)) found.push(`${rel}: imports @runout/domain/random (use @/lib/random)`);
  }
  assert.deepEqual(found, []);
});

test("P11 the create screens take their key, id source and save id from @/lib/random", () => {
  for (const rel of ["components/director/create/create-form.tsx", "app/director/team/new.tsx", "app/director/team/[id]/teams.tsx"]) {
    assert.match(read(rel), /from "@\/lib\/random";/, rel);
  }
});

test("P12 expo-crypto is pinned to the Expo SDK's listed version", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
  const sdk = JSON.parse(readFileSync(join(here, "../../node_modules/expo/bundledNativeModules.json"), "utf8")) as Record<string, string>;
  assert.equal(pkg.dependencies["expo-crypto"], sdk["expo-crypto"]);
});
