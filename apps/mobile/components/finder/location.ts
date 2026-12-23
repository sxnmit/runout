// What "Near me" says when no location came back. The location itself is read by the app's
// one location module (lib/location.ts), only on the tap, and used for that one search.
import type { Located } from "../../lib/location-core.ts";

export const NO_LOCATION = "Your location couldn't be read on this device. Search by city instead.";
export const LOCATION_REFUSED = "Your location wasn't shared, so nothing was searched. Type a city instead.";
export const LOCATION_BLOCKED = "Location is off for Runout. Turn it on in Settings, or type a city instead.";
export const LOCATION_SLOW = "Finding you took too long. Try again, or type a city.";

/** The words for a read that didn't give a position. */
export function nearMeProblem(found: Exclude<Located, { ok: true }>): string {
  if (found.reason === "denied") return found.canAskAgain ? LOCATION_REFUSED : LOCATION_BLOCKED;
  return found.reason === "timeout" ? LOCATION_SLOW : NO_LOCATION;
}
