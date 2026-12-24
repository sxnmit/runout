// The app's random values, all from lib/random-bytes.ts: expo-crypto on a phone, the browser's
// crypto on the web build, never Math.random. Screens take secureRandom, newKey and newSaveId from
// here, not from @runout/domain/random, whose plain exports read a global crypto a phone lacks.

import { newKeyFrom, secureRandomFrom } from "@runout/domain/random";
import * as ExpoCrypto from "expo-crypto";
import { Platform } from "react-native";
import { secureRandomBytes, uuidFrom } from "./random-bytes.ts";

/** `n` secure random bytes for this platform. Throws when there is no secure source. */
export function deviceRandomBytes(n: number): Uint8Array {
  return secureRandomBytes(n, { os: Platform.OS, expo: ExpoCrypto, web: globalThis.crypto });
}

/** Event ids and draw seeds. */
export const secureRandom = secureRandomFrom(deviceRandomBytes);

/** A director key: whoever holds it can change the event. */
export const newKey = newKeyFrom(deviceRandomBytes);

/** A save id (Idempotency-Key): one per queued save, so a resend is not saved twice. */
export function newSaveId(): string {
  return uuidFrom(deviceRandomBytes);
}
