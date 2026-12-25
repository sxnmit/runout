// Device keys on the keyed routes (migration 0232, docs/decisions/0041-get-my-events-back.md).
// A device key stands for the event's, league's or team's own key, and only for the thing it was
// given for. The routes keep their checks as they are: they compare the stored hash with the hash
// this file hands them, which for a device key is the stored hash it stands for (or its own hash,
// which matches nothing, when it doesn't stand for anything here). Keys that can't be device keys
// cost no database call.

import { randomBytes } from "node:crypto";
import { DEVICE_KEY_PREFIX, isDeviceKey, type DirectorKey } from "@runout/domain/access";
import type { AccessScope, Store } from "@runout/db/server";
import { hashKey } from "./save-event.ts";

/** The hash a keyed route compares with the stored one. */
export async function presentedHash(store: Pick<Store, "access">, key: DirectorKey, scope: AccessScope): Promise<string> {
  const own = hashKey(key);
  if (!isDeviceKey(key) || !store.access) return own;
  return (await store.access.resolve(own, scope)) ?? own;
}

/** For stores that look a device key up inside their own transaction (rankings, memberships). */
export async function presentedHashWith(lookup: ((hash: string, eventId: string) => Promise<string | null>) | undefined, key: string, eventId: string): Promise<string> {
  const own = hashKey(key as DirectorKey);
  if (!isDeviceKey(key) || !lookup) return own;
  return (await lookup(own, eventId)) ?? own;
}

/** A new device key: the prefix and 32 random bytes. Only its hash is ever stored. */
export const newDeviceKey = (): DirectorKey => `${DEVICE_KEY_PREFIX}${randomBytes(32).toString("base64url")}` as DirectorKey;
