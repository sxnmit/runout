import type { Rng } from "./engine";

/**
 * Random numbers from the device's cryptographic source. Draws decide who
 * plays whom with money on the table, so they should not come from a
 * predictable generator.
 */
export const secureRandom: Rng = () => {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] / 4294967296;
};

/**
 * A director key: 36 characters from 18 random bytes. Whoever holds it can
 * change the event, so it comes from the same cryptographic source.
 */
export function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("");
}
