// The app's one location module (lib/location-core.ts, used through lib/location.ts): the
// phone's expo-location path and the web's browser path, for granted, denied, unavailable and
// slow reads, and the privacy rules (ask on the tap only, coarse, nothing stored).
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { browserLocator, expoLocator, LAST_FIX_MAX_AGE_MS, type ExpoLocationModule } from "../lib/location-core.ts";

const APP = join(import.meta.dirname, "..");
const SPOT = { latitude: 43.6487, longitude: -79.3774 };
const LOW = 2;

/** A fake expo-location that records every call. */
function fakeExpo(over: Partial<ExpoLocationModule> = {}) {
  const calls: string[] = [];
  const mod: ExpoLocationModule = {
    Accuracy: { Low: LOW },
    async hasServicesEnabledAsync() {
      calls.push("services");
      return true;
    },
    async requestForegroundPermissionsAsync() {
      calls.push("ask");
      return { granted: true, canAskAgain: true };
    },
    async getLastKnownPositionAsync(options) {
      calls.push(`last:${options?.maxAge}`);
      return null;
    },
    async getCurrentPositionAsync(options) {
      calls.push(`current:${options?.accuracy}:${options?.mayShowUserSettingsDialog}`);
      return { coords: SPOT };
    },
    ...over,
  };
  return { mod, calls };
}

test("phone, granted: asks for foreground permission, then one coarse read with no settings dialog", async () => {
  const { mod, calls } = fakeExpo();
  assert.deepEqual(await expoLocator(mod).locate(), { ok: true, ...SPOT });
  assert.deepEqual(calls, ["ask", "services", `last:${LAST_FIX_MAX_AGE_MS}`, `current:${LOW}:false`]);
});

test("phone, granted: a recent fix the phone already holds is used without a new read", async () => {
  const { mod, calls } = fakeExpo({ getLastKnownPositionAsync: async () => ({ coords: { latitude: 45.5, longitude: -73.57 } }) });
  assert.deepEqual(await expoLocator(mod).locate(), { ok: true, latitude: 45.5, longitude: -73.57 });
  assert.ok(!calls.some((c) => c.startsWith("current")));
});

test("phone, denied: no read at all, and whether the phone will ask again", async () => {
  for (const canAskAgain of [true, false]) {
    const { mod, calls } = fakeExpo({
      requestForegroundPermissionsAsync: async () => {
        calls.push("ask");
        return { granted: false, canAskAgain };
      },
    });
    assert.deepEqual(await expoLocator(mod).locate(), { ok: false, reason: "denied", canAskAgain });
    assert.deepEqual(calls, ["ask"]);
  }
});

test("phone, unavailable: no module, Location Services off, a failed read, a broken fix", async () => {
  assert.deepEqual(await expoLocator(null).locate(), { ok: false, reason: "unavailable" });
  const off = fakeExpo({ hasServicesEnabledAsync: async () => false });
  assert.deepEqual(await expoLocator(off.mod).locate(), { ok: false, reason: "unavailable" });
  assert.ok(!off.calls.some((c) => c.startsWith("current")));
  const fails = fakeExpo({ getCurrentPositionAsync: () => Promise.reject(new Error("no provider")) });
  assert.deepEqual(await expoLocator(fails.mod).locate(), { ok: false, reason: "unavailable" });
  const askFails = fakeExpo({ requestForegroundPermissionsAsync: () => Promise.reject(new Error("no activity")) });
  assert.deepEqual(await expoLocator(askFails.mod).locate(), { ok: false, reason: "unavailable" });
  const nan = fakeExpo({ getCurrentPositionAsync: async () => ({ coords: { latitude: Number.NaN, longitude: 1 } }) });
  assert.deepEqual(await expoLocator(nan.mod).locate(), { ok: false, reason: "unavailable" });
});

test("phone, slow: a read that never answers ends as timeout", async () => {
  const { mod } = fakeExpo({ getCurrentPositionAsync: () => new Promise(() => {}) });
  assert.deepEqual(await expoLocator(mod).locate({ timeoutMs: 20 }), { ok: false, reason: "timeout" });
});

test("web: the browser's geolocation, coarse, for granted, denied, unavailable and slow", async () => {
  let asked: unknown;
  const ok = {
    getCurrentPosition(yes: (p: { coords: typeof SPOT }) => void, _no: unknown, options: unknown) {
      asked = options;
      yes({ coords: SPOT });
    },
  };
  assert.deepEqual(await browserLocator(ok).locate(), { ok: true, ...SPOT });
  assert.deepEqual(asked, { enableHighAccuracy: false, timeout: 15_000, maximumAge: LAST_FIX_MAX_AGE_MS });
  const failing = (code?: number) => ({ getCurrentPosition: (_y: unknown, no: (e: { code?: number }) => void) => no({ code }) });
  assert.deepEqual(await browserLocator(failing(1)).locate(), { ok: false, reason: "denied", canAskAgain: true });
  assert.deepEqual(await browserLocator(failing(2)).locate(), { ok: false, reason: "unavailable" });
  assert.deepEqual(await browserLocator(failing(3)).locate(), { ok: false, reason: "timeout" });
  assert.deepEqual(await browserLocator(undefined).locate(), { ok: false, reason: "unavailable" });
  const throws = {
    getCurrentPosition() {
      throw new Error("insecure");
    },
  };
  assert.deepEqual(await browserLocator(throws).locate(), { ok: false, reason: "unavailable" });
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (["node_modules", "dist", ".expo", "tests"].includes(name)) return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("one location module: only lib/location.ts reads expo-location or the browser's geolocation, and nothing stores a position", () => {
  for (const file of sources(APP)) {
    const rel = relative(APP, file);
    const text = readFileSync(file, "utf8");
    if (rel !== "lib/location.ts") assert.doesNotMatch(text, /from "expo-location"/, `${rel} imports expo-location`);
    if (!["lib/location.ts", "lib/location-core.ts"].includes(rel)) assert.doesNotMatch(text, /navigator\??\.geolocation|getCurrentPosition\(/, `${rel} reads geolocation itself`);
  }
  const core = readFileSync(join(APP, "lib/location-core.ts"), "utf8") + readFileSync(join(APP, "lib/location.ts"), "utf8");
  assert.doesNotMatch(core, /setItem|SecureStore|localStorage|Background|watchPosition|Accuracy\.(High|Highest|BestForNavigation)/);
});

test("app.json: foreground and coarse only, with a reason, no background, motion or precise asks", () => {
  const expo = JSON.parse(readFileSync(join(APP, "app.json"), "utf8")).expo;
  const plugin = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-location");
  assert.ok(plugin, "expo-location plugin");
  const o = plugin[1];
  assert.match(o.locationWhenInUsePermission, /only when you tap Near me/);
  for (const key of ["locationAlwaysAndWhenInUsePermission", "locationAlwaysPermission", "locationFullAccuracyPermission", "motionUsagePermission", "isIosBackgroundLocationEnabled", "isAndroidBackgroundLocationEnabled", "isAndroidForegroundServiceEnabled"]) {
    assert.equal(o[key], false, key);
  }
  assert.equal(o.isIosReducedAccuracyByDefault, true);
  assert.deepEqual(expo.android.blockedPermissions, ["android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_BACKGROUND_LOCATION"]);
});
