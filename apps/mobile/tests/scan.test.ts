// The Scan screen's steps (lib/scan.ts): the camera only after a tap, a way on after a
// denial, and nothing opened for a code that isn't Runout's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINK_HOST } from "../lib/links.ts";
import { codeRead, NOT_RUNOUT, tapScan, type CameraAccess, type Permission, type Step } from "../lib/scan.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function fakeCamera(answer: Permission | Error) {
  let asked = 0;
  const camera: CameraAccess = {
    async request() {
      asked += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { camera, asked: () => asked };
}

test("the camera is asked for on the tap, and a yes starts scanning", async () => {
  const { camera, asked } = fakeCamera({ granted: true, canAskAgain: true });
  const shown: Step[] = [];
  assert.equal(asked(), 0);
  const next = await tapScan(camera, (s) => shown.push(s));
  assert.equal(asked(), 1);
  assert.deepEqual(shown, [{ step: "asking" }, { step: "scanning", notice: null }]);
  assert.deepEqual(next, { step: "scanning", notice: null });
});

test("a denial leaves the Settings step, whether or not the phone lets us ask again", async () => {
  for (const canAskAgain of [true, false]) {
    const { camera } = fakeCamera({ granted: false, canAskAgain });
    assert.deepEqual(await tapScan(camera, () => {}), { step: "denied", canAskAgain });
  }
});

test("no camera module, or one that fails, falls back to typing the link", async () => {
  assert.deepEqual(await tapScan(null, () => {}), { step: "no-camera" });
  const { camera } = fakeCamera(new Error("no camera"));
  assert.deepEqual(await tapScan(camera, () => {}), { step: "no-camera" });
});

test("a Runout code opens its event; any other code says so and opens nothing", () => {
  assert.deepEqual(codeRead(`https://${LINK_HOST}/join/abc123`), { open: "/open/abc123?from=join" });
  assert.deepEqual(codeRead("https://example.com/promo"), { step: { step: "scanning", notice: NOT_RUNOUT } });
  assert.equal(NOT_RUNOUT, "That isn't a Runout code");
});

test("the Scan screen asks for the camera only inside the Scan button's tap", () => {
  const screen = readFileSync(join(root, "app/scan/index.tsx"), "utf8");
  const calls = screen.match(/tapScan\(/g) ?? [];
  assert.equal(calls.length, 1);
  assert.match(screen, /onPress=\{\(\) => tapScan\(camera, setStep\)\}/);
  assert.doesNotMatch(screen, /\.request\(/);
  // The camera view is drawn only once the person said yes.
  assert.match(screen, /step\.step === "scanning" \?[\s\S]*<CameraScanner/);
});
