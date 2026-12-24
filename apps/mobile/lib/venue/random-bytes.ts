// The phone's random source for a checkout's payment key (newCheckoutKey), kept apart from
// lib/venue/use-pos.ts so Node tests can run it without React Native.
//
// On iOS and Android it reads expo-crypto's getRandomValues (the system's secure random):
// React Native 0.88 and Expo SDK 58 put no crypto.getRandomValues on the global object. On
// the web build it reads the browser's crypto.getRandomValues. There is no Math.random
// fallback: with neither source it throws, so a weak key is never made.

/** A crypto.getRandomValues that fills the array it is given (expo-crypto's or the browser's). */
export type FillRandom = { getRandomValues<T extends Uint8Array>(bytes: T): T };

export type RandomSources = {
  /** Platform.OS: "web" for the web build, anything else is a phone. */
  os: string;
  /** expo-crypto's module, used on a phone. */
  expo?: Partial<FillRandom> | null;
  /** globalThis.crypto, used on the web build. */
  web?: Partial<FillRandom> | null;
};

export const NO_RANDOM_SOURCE = "This device has no secure random source, so no payment key can be made.";

/** The source for this platform: expo-crypto on a phone, the browser's crypto on the web. */
export function pickRandomSource({ os, expo, web }: RandomSources): FillRandom {
  const source = os === "web" ? web : expo;
  if (!source || typeof source.getRandomValues !== "function") throw new Error(NO_RANDOM_SOURCE);
  return source as FillRandom;
}

/**
 * `n` random bytes from the platform's secure source. Throws when there is none, and when a
 * source hands back 8 or more bytes that are all zero (it did not fill them; the odds of that
 * from a real source are 1 in 2^64).
 */
export function secureRandomBytes(n: number, sources: RandomSources): Uint8Array {
  const source = pickRandomSource(sources);
  const bytes = new Uint8Array(n);
  source.getRandomValues(bytes);
  if (n >= 8 && bytes.every((b) => b === 0)) throw new Error(NO_RANDOM_SOURCE);
  return bytes;
}
