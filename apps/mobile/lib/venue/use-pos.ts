// POS3-4 phone (tests/pos34-contract.md): the app's calls to POS3's order routes and POS4's
// cash checkout and receipt routes, on lib/api.ts's own `api` (as use-floor.ts's floorClient),
// and the phone's random source for a checkout's payment key.

import { api } from "../api.ts";
import { createPosClient, type PosClient } from "./pos-client.ts";

/** The app's calls to the menu, tab line, checkout and receipt routes. */
export const posClient: PosClient = createPosClient(api);

/**
 * `n` random bytes for a payment key (newCheckoutKey). The phone's crypto.getRandomValues when
 * its engine has it; otherwise Math.random, as lib/director/device.ts's save ids do. A payment
 * key only has to be unique per venue: it is not a secret (a replay answers only the venue's own
 * staff, who can read every receipt of the venue anyway).
 */
export function phoneRandomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}
