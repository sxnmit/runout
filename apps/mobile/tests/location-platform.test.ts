// Phones (iOS and Android) read the location through expo-location, never the browser's
// geolocation; only the web build uses the browser. Two layers: pickLocator in
// lib/location-core.ts, and the real lib/location.ts loaded with a fake react-native Platform
// and a fake expo-location, so the one line that hands phones to expo-location is tested too.
// Putting the old browser-only path back in lib/location.ts makes these fail.
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test, { afterEach } from "node:test";
import { canLocateOn, LAST_FIX_MAX_AGE_MS, pickLocator, type BrowserGeolocation, type ExpoLocationModule } from "../lib/location-core.ts";

const PHONE_SPOT = { latitude: 43.6487, longitude: -79.3774 };
const BROWSER_SPOT = { latitude: 45.5017, longitude: -73.5673 };
const LOW = 2;

type Fakes = { expo: ExpoLocationModule; browser: BrowserGeolocation; calls: string[] };

/** A fake expo-location and a fake browser geolocation that answer different places and record every call. */
function fakes(): Fakes {
  const calls: string[] = [];
  const expo: ExpoLocationModule = {
    Accuracy: { Low: LOW },
    async hasServicesEnabledAsync() {
      calls.push("expo:services");
      return true;
    },
    async requestForegroundPermissionsAsync() {
      calls.push("expo:ask");
      return { granted: true, canAskAgain: true };
    },
    async getLastKnownPositionAsync() {
      calls.push("expo:last");
      return null;
    },
    async getCurrentPositionAsync(options) {
      calls.push(`expo:current:${options?.accuracy}`);
      return { coords: PHONE_SPOT };
    },
  };
  const browser: BrowserGeolocation = {
    getCurrentPosition(ok) {
      calls.push("browser:read");
      ok({ coords: BROWSER_SPOT });
    },
  };
  return { expo, browser, calls };
}

const PHONE_CALLS = ["expo:ask", "expo:services", "expo:last", `expo:current:${LOW}`];

// ---- pickLocator (pure).

for (const os of ["ios", "android"]) {
  test(`pickLocator, ${os}: reads through expo-location and never touches the browser's geolocation`, async () => {
    const { expo, browser, calls } = fakes();
    assert.deepEqual(await pickLocator(os, browser, expo).locate(), { ok: true, ...PHONE_SPOT });
    assert.deepEqual(calls, PHONE_CALLS);
  });

  test(`pickLocator, ${os}: no expo-location module is "unavailable", not a fall back to the browser`, async () => {
    const { browser, calls } = fakes();
    assert.deepEqual(await pickLocator(os, browser, null).locate(), { ok: false, reason: "unavailable" });
    assert.deepEqual(calls, []);
  });
}

test("pickLocator, web: reads the browser's geolocation and never calls expo-location", async () => {
  const { expo, browser, calls } = fakes();
  assert.deepEqual(await pickLocator("web", browser, expo).locate(), { ok: true, ...BROWSER_SPOT });
  assert.deepEqual(calls, ["browser:read"]);
});

test("canLocateOn: phones always can; the web build only with a browser geolocation", () => {
  const { browser } = fakes();
  for (const os of ["ios", "android"]) {
    assert.equal(canLocateOn(os, null), true, os);
    assert.equal(canLocateOn(os, browser), true, os);
  }
  assert.equal(canLocateOn("web", browser), true);
  assert.equal(canLocateOn("web", null), false);
  assert.equal(canLocateOn("web", undefined), false);
});

// ---- The real lib/location.ts, with react-native and expo-location swapped for fakes.

type FakeGlobals = { __runoutFakeOS?: string; __runoutFakeExpo?: ExpoLocationModule };
const fakeGlobals = globalThis as FakeGlobals;

const FAKE_REACT_NATIVE = `export const Platform = { get OS() { return globalThis.__runoutFakeOS; } };`;
const FAKE_EXPO_LOCATION = [
  `const mod = () => globalThis.__runoutFakeExpo;`,
  `export const Accuracy = { Low: ${LOW} };`,
  ...["hasServicesEnabledAsync", "requestForegroundPermissionsAsync", "getLastKnownPositionAsync", "getCurrentPositionAsync"].map(
    (name) => `export const ${name} = (...args) => mod().${name}(...args);`,
  ),
].join("\n");
const dataUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
// module.registerHooks is in Node 22.15+; the repo's @types/node predates it.
const { registerHooks } = nodeModule as unknown as { registerHooks(hooks: { resolve: ResolveHook }): unknown };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "react-native") return { url: dataUrl(FAKE_REACT_NATIVE), shortCircuit: true };
    if (specifier === "expo-location") return { url: dataUrl(FAKE_EXPO_LOCATION), shortCircuit: true };
    return next(specifier, context);
  },
});

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

/** Sets the fake platform and a navigator whose geolocation is `browser` (or none). */
function onPlatform(os: string, f: Fakes, browser: BrowserGeolocation | null = f.browser) {
  fakeGlobals.__runoutFakeOS = os;
  fakeGlobals.__runoutFakeExpo = f.expo;
  Object.defineProperty(globalThis, "navigator", { value: browser ? { geolocation: browser } : {}, configurable: true, writable: true });
}

afterEach(() => {
  delete fakeGlobals.__runoutFakeOS;
  delete fakeGlobals.__runoutFakeExpo;
  if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});

const location = await import("../lib/location.ts");

for (const os of ["ios", "android"]) {
  test(`lib/location.ts on ${os}: locate() uses expo-location even when a navigator.geolocation exists`, async () => {
    const f = fakes();
    onPlatform(os, f);
    assert.deepEqual(await location.locate(), { ok: true, ...PHONE_SPOT });
    assert.deepEqual(f.calls, PHONE_CALLS);
    assert.ok(!f.calls.includes("browser:read"), "a phone read the browser's geolocation");
  });

  test(`lib/location.ts on ${os}: canLocate() is true with no browser geolocation, and locate() still reads the phone`, async () => {
    const f = fakes();
    onPlatform(os, f, null);
    assert.equal(location.canLocate(), true);
    assert.deepEqual(await location.locate(), { ok: true, ...PHONE_SPOT });
    assert.deepEqual(f.calls, PHONE_CALLS);
  });

  test(`lib/location.ts on ${os}: a no from the phone's prompt stays a no (no browser fallback)`, async () => {
    const f = fakes();
    f.expo.requestForegroundPermissionsAsync = async () => {
      f.calls.push("expo:ask");
      return { granted: false, canAskAgain: false };
    };
    onPlatform(os, f);
    assert.deepEqual(await location.locate(), { ok: false, reason: "denied", canAskAgain: false });
    assert.deepEqual(f.calls, ["expo:ask"]);
  });
}

test("lib/location.ts on web: locate() uses the browser's geolocation and never expo-location", async () => {
  const f = fakes();
  onPlatform("web", f);
  assert.equal(location.canLocate(), true);
  assert.deepEqual(await location.locate(), { ok: true, ...BROWSER_SPOT });
  assert.deepEqual(f.calls, ["browser:read"]);
});

test("lib/location.ts on web: no browser geolocation means canLocate() is false and locate() is unavailable", async () => {
  const f = fakes();
  onPlatform("web", f, null);
  assert.equal(location.canLocate(), false);
  assert.deepEqual(await location.locate(), { ok: false, reason: "unavailable" });
  assert.deepEqual(f.calls, []);
});

test("lib/location.ts: the phone read keeps the recent-fix window", async () => {
  const f = fakes();
  const ages: unknown[] = [];
  f.expo.getLastKnownPositionAsync = async (options) => {
    ages.push(options?.maxAge);
    return null;
  };
  onPlatform("ios", f);
  await location.locate();
  assert.deepEqual(ages, [LAST_FIX_MAX_AGE_MS]);
});
