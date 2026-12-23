// Where the person is, for "Near me" and Near you. The one location module screens import:
// the web build uses the browser's geolocation, the phone builds expo-location (foreground,
// coarse, see app.json). Asked only on a tap; nothing is stored. Logic and tests live in
// lib/location-core.ts.
import * as ExpoLocation from "expo-location";
import { Platform } from "react-native";
import { canLocateOn, pickLocator, type BrowserGeolocation, type Located, type Locator } from "./location-core.ts";

export type { Coordinates, Located } from "./location-core.ts";

const browserGeolocation = (): BrowserGeolocation | null => (globalThis as { navigator?: { geolocation?: BrowserGeolocation } }).navigator?.geolocation ?? null;

// Read Platform.OS on each call (tests/location.test.ts loads this file with a fake platform).
const locator = (): Locator => pickLocator(Platform.OS, browserGeolocation(), ExpoLocation);

/** Whether this build can ask for a location at all (hide the button when it can't). */
export const canLocate = (): boolean => canLocateOn(Platform.OS, browserGeolocation());

/** Asks once, on the person's tap. The prompt is the phone's or the browser's own. */
export const locate = (timeoutMs?: number): Promise<Located> => locator().locate({ timeoutMs });
