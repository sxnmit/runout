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
