// The phone's position for Near you, asked for only when the person taps Use my location.
// The web build uses the browser's own location prompt. The phone builds have no location
// package yet (expo-location isn't in the lockfile), so there the button is not shown and
// Near you takes a city instead; adding expo-location later changes only this file.

import { Platform } from "react-native";

export type Position = { ok: true; latitude: number; longitude: number } | { ok: false; reason: "denied" | "unavailable" | "timeout" };

type Geolocation = {
  getCurrentPosition(
    ok: (p: { coords: { latitude: number; longitude: number } }) => void,
    fail: (e: { code: number }) => void,
    options: { enableHighAccuracy: boolean; timeout: number; maximumAge: number },
  ): void;
};

const geolocation = (): Geolocation | null =>
  Platform.OS === "web" ? ((globalThis as { navigator?: { geolocation?: Geolocation } }).navigator?.geolocation ?? null) : null;

/** Whether this build can ask for the phone's position at all. */
export const canLocate = (): boolean => geolocation() !== null;

/** Asks for the position once. The prompt is the browser's or the phone's own. */
export function locate(timeoutMs = 10_000): Promise<Position> {
  const geo = geolocation();
  if (!geo) return Promise.resolve({ ok: false, reason: "unavailable" });
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => resolve({ ok: true, latitude: p.coords.latitude, longitude: p.coords.longitude }),
      // 1 is PERMISSION_DENIED, 3 is TIMEOUT in the Geolocation API.
      (e) => resolve({ ok: false, reason: e.code === 1 ? "denied" : e.code === 3 ? "timeout" : "unavailable" }),
      // A town-level fix is enough to sort halls, and comes faster.
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 10 * 60_000 },
    );
  });
}
