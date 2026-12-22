// The Scan screen's steps (lib/scan.ts): the camera only after a tap, a way on after a
// denial, and nothing opened for a code that isn't Runout's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINK_HOST } from "../lib/links.ts";
import { codeRead, NOT_RUNOUT, tapScan, toPermission, type CameraAccess, type Permission, type Step } from "../lib/scan.ts";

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

test("expo-camera's permission answers: only a grant scans, and canAskAgain picks the way on", async () => {
  // What requestCameraPermissionsAsync answers in each state, as the screen reads it.
  const cases: { name: string; answer: Parameters<typeof toPermission>[0]; step: Step }[] = [
    { name: "granted", answer: { status: "granted", granted: true, canAskAgain: true }, step: { step: "scanning", notice: null } },
    { name: "denied, can ask again", answer: { status: "denied", granted: false, canAskAgain: true }, step: { step: "denied", canAskAgain: true } },
    { name: "denied for good", answer: { status: "denied", granted: false, canAskAgain: false }, step: { step: "denied", canAskAgain: false } },
    { name: "prompt dismissed", answer: { status: "undetermined", granted: false, canAskAgain: true }, step: { step: "denied", canAskAgain: true } },
    // A mismatched answer never scans.
    { name: "granted flag with a denied status", answer: { status: "denied", granted: true, canAskAgain: false }, step: { step: "denied", canAskAgain: false } },
  ];
  for (const c of cases) {
    const camera: CameraAccess = { request: async () => toPermission(c.answer) };
    assert.deepEqual(await tapScan(camera, () => {}), c.step, c.name);
  }
});

test("a denial that can ask again asks again on the next tap, and a later yes scans", async () => {
  const answers: Permission[] = [
    { granted: false, canAskAgain: true },
    { granted: true, canAskAgain: true },
  ];
  let asked = 0;
  const camera: CameraAccess = { request: async () => answers[asked++] };
  assert.deepEqual(await tapScan(camera, () => {}), { step: "denied", canAskAgain: true });
  assert.deepEqual(await tapScan(camera, () => {}), { step: "scanning", notice: null });
  assert.equal(asked, 2);
});

test("the camera seam uses expo-camera: permission only in request(), QR codes only", () => {
  const seam = readFileSync(join(root, "components/scan/camera.tsx"), "utf8");
  assert.match(seam, /from "expo-camera"/);
  // The system prompt is asked for only inside request (the Scan tap), never at import.
  const asks = seam.match(/requestCameraPermissionsAsync\(/g) ?? [];
  assert.equal(asks.length, 1);
  assert.match(seam, /request: async \(\) => toPermission\(await Camera\.requestCameraPermissionsAsync\(\)\)/);
  assert.doesNotMatch(seam, /useCameraPermissions|getCameraPermissionsAsync|Microphone/);
  assert.match(seam, /barcodeTypes: \["qr"\]/);
  assert.match(seam, /onBarcodeScanned=\{\(\{ data \}\) => onCode\(data\)\}/);
  // The screen still imports the camera only through the seam.
  const screen = readFileSync(join(root, "app/scan/index.tsx"), "utf8");
  assert.doesNotMatch(screen, /expo-camera/);
  assert.match(screen, /step\.step === "denied" && step\.canAskAgain/);
});

test("app.json has the expo-camera plugin with the reason text and no microphone", () => {
  const config = JSON.parse(readFileSync(join(root, "app.json"), "utf8")) as {
    expo: { plugins: (string | [string, Record<string, unknown>])[]; ios: { infoPlist: Record<string, string> } };
  };
  const plugin = config.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-camera") as [string, Record<string, unknown>];
  assert.ok(plugin, "expo-camera plugin listed");
  assert.equal(plugin[1].cameraPermission, config.expo.ios.infoPlist.NSCameraUsageDescription);
  assert.equal(plugin[1].microphonePermission, false);
  assert.equal(plugin[1].recordAudioAndroid, false);
});
