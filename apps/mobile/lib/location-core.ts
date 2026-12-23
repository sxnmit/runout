// The app's one way to read where the person is, for "Near me" (Events tab, hall finder) and
// Home's Near you. Pure: the platform's location is passed in, so tests run it without a phone.
// Screens import lib/location.ts, which picks the browser's location on the web build and
// expo-location on the phone builds.
//
// Privacy rules every caller keeps:
// - Ask only when the person taps the button, never on open or in the background.
// - Coarse only: a town-level fix (Low accuracy; the Android build also leaves fine location
//   out of its permissions, and iOS asks for reduced accuracy by default).
// - Nothing is kept: the result goes into that one request (rounded before it is sent) and is
//   not stored on the phone or sent anywhere else.

export type Coordinates = { latitude: number; longitude: number };

/**
 * One read. `denied`: the person said no (or said no before and the phone won't ask again:
 * canAskAgain false, so the words can point to Settings). `unavailable`: this build or phone
 * can't read a location (no location support, Location Services off, a read error).
 * `timeout`: no fix in time.
 */
export type Located =
  | ({ ok: true } & Coordinates)
  | { ok: false; reason: "denied"; canAskAgain: boolean }
  | { ok: false; reason: "unavailable" | "timeout" };

export type LocateOptions = { timeoutMs?: number };

/** Reads the position once. Each platform below makes one. */
export type Locator = { locate(options?: LocateOptions): Promise<Located> };

export const LOCATE_TIMEOUT_MS = 15_000;
/** An older fix the phone already holds is fine for "near me" if it is this recent. */
export const LAST_FIX_MAX_AGE_MS = 5 * 60_000;

const coords = (c: { latitude: number; longitude: number }): Located =>
  Number.isFinite(c.latitude) && Number.isFinite(c.longitude) ? { ok: true, latitude: c.latitude, longitude: c.longitude } : { ok: false, reason: "unavailable" };

// ---- Web: the browser's own geolocation and its own prompt.

export type BrowserGeolocation = {
  getCurrentPosition(
    ok: (p: { coords: { latitude: number; longitude: number } }) => void,
    fail: (e: { code?: number }) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
};

export function browserLocator(geo: BrowserGeolocation | undefined | null): Locator {
  return {
    locate({ timeoutMs = LOCATE_TIMEOUT_MS } = {}) {
      if (!geo || typeof geo.getCurrentPosition !== "function") return Promise.resolve({ ok: false, reason: "unavailable" });
      return new Promise((resolve) => {
        try {
          geo.getCurrentPosition(
            (p) => resolve(coords(p.coords)),
            // 1 is PERMISSION_DENIED and 3 is TIMEOUT in the Geolocation API. A browser asks
            // again on the next tap unless the site is blocked, which a page can't tell.
            (e) => resolve(e?.code === 1 ? { ok: false, reason: "denied", canAskAgain: true } : { ok: false, reason: e?.code === 3 ? "timeout" : "unavailable" }),
            // A town-level guess is plenty, and a fresh fix isn't needed.
            { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: LAST_FIX_MAX_AGE_MS },
          );
        } catch {
          // Some browsers throw instead of calling fail (an insecure page, a blocked frame).
          resolve({ ok: false, reason: "unavailable" });
        }
      });
    },
  };
}

// ---- Phone: expo-location. Only the calls used here, so tests pass a fake module.

type Permission = { granted: boolean; canAskAgain: boolean };
type Fix = { coords: { latitude: number; longitude: number } };

export type ExpoLocationModule = {
  hasServicesEnabledAsync(): Promise<boolean>;
  requestForegroundPermissionsAsync(): Promise<Permission>;
  getLastKnownPositionAsync(options?: { maxAge?: number }): Promise<Fix | null>;
  getCurrentPositionAsync(options?: { accuracy?: number; mayShowUserSettingsDialog?: boolean }): Promise<Fix>;
  Accuracy: { Low: number };
};

const TIMED_OUT = Symbol("timeout");

function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function expoLocator(mod: ExpoLocationModule | null | undefined): Locator {
  return {
    async locate({ timeoutMs = LOCATE_TIMEOUT_MS } = {}) {
      if (!mod) return { ok: false, reason: "unavailable" };
      try {
        // Foreground ("while using the app") only. The phone shows its own prompt the first
        // time; after a no it may answer straight away with canAskAgain false.
        const permission = await mod.requestForegroundPermissionsAsync();
        if (!permission.granted) return { ok: false, reason: "denied", canAskAgain: permission.canAskAgain };
        if (!(await mod.hasServicesEnabledAsync())) return { ok: false, reason: "unavailable" };
        const last = await mod.getLastKnownPositionAsync({ maxAge: LAST_FIX_MAX_AGE_MS });
        if (last) return coords(last.coords);
        // Low accuracy: cell and Wi-Fi, no GPS, and no "turn on precise location" dialog.
        const fix = await within(mod.getCurrentPositionAsync({ accuracy: mod.Accuracy.Low, mayShowUserSettingsDialog: false }), timeoutMs);
        return fix === TIMED_OUT ? { ok: false, reason: "timeout" } : coords(fix.coords);
      } catch {
        // expo-location rejects when the read fails (no provider, services turned off mid-read).
        return { ok: false, reason: "unavailable" };
      }
    },
  };
}

// ---- Which one: phones use expo-location, only the web build uses the browser.

/**
 * The locator for a platform (react-native's Platform.OS). iOS and Android always read through
 * expo-location, never the browser's geolocation, even where a navigator.geolocation exists
 * (React Native ships one that skips the app's own permission flow). Only "web" uses the
 * browser. lib/location.ts calls this with the real platform and modules.
 */
export function pickLocator(os: string, geo: BrowserGeolocation | undefined | null, expo: ExpoLocationModule | null | undefined): Locator {
  return os === "web" ? browserLocator(geo) : expoLocator(expo);
}

/** Whether a platform can ask for a location at all: the web build only with a browser geolocation. */
export function canLocateOn(os: string, geo: BrowserGeolocation | undefined | null): boolean {
  return os !== "web" || Boolean(geo && typeof geo.getCurrentPosition === "function");
}
