// POS2 (tests/pos2-contract.md): venue staff mode sits behind a build flag, off in the v1
// store build (POS plan S-4, assumed). Expo inlines EXPO_PUBLIC_ variables when it bundles
// the app, so venueModeOn reads the exact name.
// Test-first stub: the Builder fills it in.

export const VENUE_MODE_VARIABLE = "EXPO_PUBLIC_VENUE_MODE";

/** True only for "1" or "true" (any case, spaces around ignored); anything else, or no value, is off. */
export function venueModeFrom(raw: string | null | undefined): boolean {
  void raw;
  throw new Error("POS2: venueModeFrom is not built yet");
}

/** This build's flag. */
export const venueModeOn = (): boolean => venueModeFrom(process.env.EXPO_PUBLIC_VENUE_MODE);
