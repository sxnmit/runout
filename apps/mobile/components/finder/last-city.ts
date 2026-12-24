// The last city searched, so the Events tab and the hall finder open on it next time. Only a
// city the person typed is kept; a "Near me" location never is.
import type { KeyStore } from "../../lib/session-store.ts";
import { DEFAULT_CITY } from "../home/model.ts";
import { cleanCity, createHomePlace } from "../home/place.ts";

export const LAST_CITY_KEY = "runout.finder.city";
const MAX = 60;

export async function lastCity(store: KeyStore): Promise<string> {
  try {
    return ((await store.getItemAsync(LAST_CITY_KEY)) ?? "").slice(0, MAX);
  } catch {
    // A store that can't be read (a locked keychain) just means no remembered city.
    return "";
  }
}

export async function rememberCity(store: KeyStore, city: string): Promise<void> {
  const clean = city.replace(/\s+/g, " ").trim().slice(0, MAX);
  try {
    if (clean) await store.setItemAsync(LAST_CITY_KEY, clean);
  } catch {
    // Not remembering a city is harmless: the search itself already ran.
  }
}

/**
 * The city the Events tab and the hall finder open on, so they show results at once the way Home
 * does: the last city searched here, else the city typed on Home, else Runout's home city. A
 * store that can't be read just falls through to the next.
 */
export async function openingCity(store: KeyStore): Promise<string> {
  const searched = cleanCity(await lastCity(store));
  if (searched) return searched;
  const home = await createHomePlace(store)
    .city()
    .catch(() => null);
  return home ?? DEFAULT_CITY;
}
