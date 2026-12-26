import type { Rng } from "./engine";

/** `n` random bytes from a cryptographic source. */
export type RandomBytes = (n: number) => Uint8Array;

/** The global crypto's bytes: the browser, Node and the server have it. A phone does not (see apps/mobile/lib/random.ts). */
const globalBytes: RandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/**
 * A random number in [0, 1) from `bytes`. Draws decide who plays whom with
 * money on the table, so they should not come from a predictable generator.
 */
export function secureRandomFrom(bytes: RandomBytes): Rng {
  return () => {
    const b = bytes(4);
    return ((b[0] * 2 ** 24 + b[1] * 2 ** 16 + b[2] * 2 ** 8 + b[3]) >>> 0) / 4294967296;
  };
}

/**
 * A director key from `bytes`: 36 characters from 18 random bytes. Whoever
 * holds it can change the event, so it comes from a cryptographic source.
 */
export function newKeyFrom(bytes: RandomBytes): () => string {
  return () => Array.from(bytes(18), (b) => b.toString(36).padStart(2, "0")).join("");
}

/** secureRandomFrom on the global crypto. */
export const secureRandom: Rng = secureRandomFrom(globalBytes);

/** newKeyFrom on the global crypto. */
export const newKey: () => string = newKeyFrom(globalBytes);
