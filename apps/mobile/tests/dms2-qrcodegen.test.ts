// Copied from apps/events/tests/qrcodegen.test.ts (agent/qr-share, PR 258) for the phone's copy of the encoder.
import test from "node:test";
import assert from "node:assert/strict";
import { Ecc, QrCode, QrSegment } from "../components/director/share/qrcodegen.ts";
import { FIXTURES, type Fixture } from "./dms2-qr-fixtures.ts";

// The vendored encoder (Project Nayuki's qrcodegen, MIT) checked against codes
// made by a second, independent encoder, and against the parts of the standard
// a scanner reads first.

const LEVEL = { L: Ecc.LOW, M: Ecc.MEDIUM, Q: Ecc.QUARTILE, H: Ecc.HIGH };

const rowsOf = (qr: QrCode) =>
  Array.from({ length: qr.size }, (_, y) => {
    let bits = "";
    for (let x = 0; x < qr.size; x++) bits += qr.getModule(x, y) ? "1" : "0";
    return BigInt(`0b${bits}`).toString(16).padStart(Math.ceil(qr.size / 4), "0");
  });

/** The same code the reference encoder made: byte mode, the same version, level and mask. */
const sameAs = (f: Fixture) =>
  QrCode.encodeSegments([QrSegment.makeBytes(Array.from(new TextEncoder().encode(f.text)))], LEVEL[f.level], f.version, f.version, f.mask, false);

for (const f of FIXTURES) {
  test(`encodes ${JSON.stringify(f.text.slice(0, 32))} module for module like the reference (version ${f.version}, ${f.level})`, () => {
    const qr = sameAs(f);
    assert.equal(qr.size, f.version * 4 + 17);
    assert.equal(qr.size, f.rows.length);
    assert.deepEqual(rowsOf(qr), f.rows);
  });
}

/** Reads the 15 format bits from the copy beside the top-left finder. */
function formatBits(qr: QrCode): number {
  let bits = 0;
  const put = (i: number, dark: boolean) => (bits |= (dark ? 1 : 0) << i);
  for (let i = 0; i <= 5; i++) put(i, qr.getModule(8, i));
  put(6, qr.getModule(8, 7));
  put(7, qr.getModule(8, 8));
  put(8, qr.getModule(7, 8));
  for (let i = 9; i < 15; i++) put(i, qr.getModule(14 - i, 8));
  return bits;
}

/** The format code's BCH(15,5) check, worked out here rather than taken from the encoder. */
function bchFormat(data: number): number {
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit--) if (rem & (1 << bit)) rem ^= 0x537 << (bit - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

test("a sign-up link gets three finders, timing lines and format bits a scanner can read", () => {
  const link = "https://runout.app/join/k3x9q2m7w4";
  const qr = QrCode.encodeText(link, Ecc.MEDIUM);
  // Finder rings at three corners: dark outer ring, light ring, dark 3x3 core.
  for (const [cx, cy] of [
    [3, 3],
    [qr.size - 4, 3],
    [3, qr.size - 4],
  ]) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        assert.equal(qr.getModule(cx + dx, cy + dy), ring !== 2, `finder at ${cx},${cy} offset ${dx},${dy}`);
      }
    }
  }
  // Timing lines alternate between the finders.
  for (let i = 8; i < qr.size - 8; i++) {
    assert.equal(qr.getModule(i, 6), i % 2 === 0);
    assert.equal(qr.getModule(6, i), i % 2 === 0);
  }
  // Format bits name the level and mask actually used, with a valid check code.
  const bits = formatBits(qr);
  const data = (bits ^ 0x5412) >> 10;
  assert.equal(bits, bchFormat(data));
  assert.equal(data & 7, qr.mask);
  assert.equal(data >> 3, qr.errorCorrectionLevel.formatBits);
  // The level is never below the one asked for.
  assert.ok([Ecc.MEDIUM, Ecc.QUARTILE, Ecc.HIGH].includes(qr.errorCorrectionLevel));
});

test("the automatically chosen mask gives the same code as asking for that mask", () => {
  for (const f of FIXTURES) {
    const auto = QrCode.encodeText(f.text, LEVEL[f.level]);
    const forced = QrCode.encodeSegments(QrSegment.makeSegments(f.text), auto.errorCorrectionLevel, auto.version, auto.version, auto.mask, false);
    assert.deepEqual(rowsOf(auto), rowsOf(forced));
  }
});

test("text too long for any QR code is refused, not cut short", () => {
  assert.throws(() => QrCode.encodeText("x".repeat(3000), Ecc.MEDIUM), /Data too long/);
});
