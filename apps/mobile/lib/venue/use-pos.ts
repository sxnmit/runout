// POS3-4 phone (tests/pos34-contract.md): the app's calls to POS3's order routes and POS4's
// cash checkout and receipt routes, on lib/api.ts's own `api` (as use-floor.ts's floorClient),
// and the phone's random source for a checkout's payment key.

import * as ExpoCrypto from "expo-crypto";
import { Platform } from "react-native";
import { api } from "../api.ts";
import { createPosClient, type PosClient } from "./pos-client.ts";
import { secureRandomBytes } from "./random-bytes.ts";

/** The app's calls to the menu, tab line, checkout and receipt routes. */
export const posClient: PosClient = createPosClient(api);

/**
 * `n` random bytes for a payment key (newCheckoutKey): expo-crypto on a phone, the browser's
 * crypto.getRandomValues on the web build (lib/venue/random-bytes.ts). Throws when neither is
 * there rather than making a weak key.
 */
export function phoneRandomBytes(n: number): Uint8Array {
  return secureRandomBytes(n, { os: Platform.OS, expo: ExpoCrypto, web: globalThis.crypto });
}
