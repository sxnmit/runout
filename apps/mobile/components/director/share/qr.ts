// Turns a public link into the pieces of a QR code drawn with react-native-svg, as the web
// draft's apps/events/components/qr/svg.ts does. No colours here: the screen draws dark modules
// on a light ground from the kit's tokens, since scanners expect dark on light whatever the theme.
// Pure: no React Native import, so Node tests run it.

import { Ecc, QrCode } from "./qrcodegen.ts";

/** Light modules around the code. The standard asks for at least 4, and scanners rely on it. */
export const QUIET_ZONE = 4;

export type QrDrawing = {
  /** Modules across, quiet zone included: the SVG's viewBox is 0 0 side side. */
  side: number;
  /** One path for every dark module, one unit per module. */
  path: string;
  /** Modules across, without the quiet zone. */
  size: number;
};

/** Medium error correction survives a smudged screen or glare; the encoder raises it for free when the code would not grow. */
export function encode(text: string): QrCode {
  return QrCode.encodeText(text, Ecc.MEDIUM);
}

/** Draws each row of dark modules as runs, so a long link stays a small path. */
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
