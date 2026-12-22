// The phone's location, read only when the person taps "Near me", used for that one search and
// never saved. The web build has the browser's geolocation. The phone builds need expo-location,
// which isn't in the lockfile yet (a lead decision, like expo-camera): until then this answers
// "unavailable" there and the screens offer the city search instead.

export type Position = { latitude: number; longitude: number };
export type Located = { ok: true; position: Position } | { ok: false; message: string };

type Geolocation = {
  getCurrentPosition(
    ok: (p: { coords: { latitude: number; longitude: number } }) => void,
    fail: (e: { code?: number }) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
};

export const NO_LOCATION = "This version of the app can't read your location yet. Search by city instead.";
export const LOCATION_REFUSED = "Your location wasn't shared, so nothing was searched. Type a city instead.";

/** Reads the location once. `geo` is the platform's geolocation, passed in for tests. */
export function locate(geo: Geolocation | undefined = (globalThis as { navigator?: { geolocation?: Geolocation } }).navigator?.geolocation): Promise<Located> {
  if (!geo || typeof geo.getCurrentPosition !== "function") return Promise.resolve({ ok: false, message: NO_LOCATION });
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => resolve({ ok: true, position: { latitude: p.coords.latitude, longitude: p.coords.longitude } }),
      () => resolve({ ok: false, message: LOCATION_REFUSED }),
      // A city-block guess is plenty for "near me", and a fresh fix isn't needed.
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  });
}
