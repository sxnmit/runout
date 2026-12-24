// The city Home's Near you card searches, when the person typed one. Kept only on the phone.
// A position from Use my location is never saved: it is asked for again each time.
// Pure (the store is passed in) so tests run it with a stand-in.

import type { KeyStore } from "../../lib/session-store.ts";

const KEY = "runout_home.city";
/** The finder's own limit on a city name is longer; a city past this is a typo. */
export const MAX_CITY = 80;

/** A typed city, tidied, or null when there's nothing to search for. */
export function cleanCity(raw: string): string | null {
  const city = raw.replace(/\s+/g, " ").trim().slice(0, MAX_CITY);
  return city.length >= 2 ? city : null;
}

export function createHomePlace(store: KeyStore) {
  return {
    async city(): Promise<string | null> {
      const saved = await store.getItemAsync(KEY);
      return saved ? cleanCity(saved) : null;
    },
    async setCity(raw: string): Promise<string | null> {
      const city = cleanCity(raw);
      if (city) await store.setItemAsync(KEY, city);
      return city;
    },
    clear: () => store.deleteItemAsync(KEY),
  };
}
