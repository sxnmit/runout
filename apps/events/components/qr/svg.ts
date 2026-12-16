// Turns text into the pieces of a QR code drawn as SVG. Kept free of React so
// the unit tests can check it in Node.

import { Ecc, QrCode } from "./qrcodegen.ts";

/** Light modules around the code. The standard asks for at least 4, and scanners rely on it. */
export const QUIET_ZONE = 4;

/**
 * Black on white whatever the theme: scanners expect dark modules on a light
 * ground, and a dark theme must not flip that.
 */
export const DARK = "#000000";
export const LIGHT = "#ffffff";

export type QrDrawing = {
  /** Modules across, quiet zone included: the SVG's viewBox is 0 0 side side. */
  side: number;
  /** One path for every dark module, one unit per module. */
  path: string;
  /** Modules across, without the quiet zone. */
  size: number;
};

/**
 * Medium error correction, which survives a smudged phone screen or a glare
 * spot on a TV. The encoder raises it for free when the code would not grow.
 */
export function encode(text: string): QrCode {
  return QrCode.encodeText(text, Ecc.MEDIUM);
}

/** Draws each row of dark modules as runs, so a long URL stays a small path. */
export function drawQr(text: string): QrDrawing {
  const qr = encode(text);
  const parts: string[] = [];
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.getModule(x, y)) {
        x++;
        continue;
      }
      const start = x;
      while (x < qr.size && qr.getModule(x, y)) x++;
      parts.push(`M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`);
    }
  }
  return { side: qr.size + QUIET_ZONE * 2, path: parts.join(""), size: qr.size };
}
