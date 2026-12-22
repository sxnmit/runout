// The camera the Scan screen reads QR codes with. Behind this one file so the screen and
// lib/scan.ts never import a camera package directly.
//
// TODO(lead/Sunny): this build has no camera package. The repo's lockfile has none, and agents
// may install only what the lockfile lists. With approval, run `npx expo install expo-camera`
// in apps/mobile, add the "expo-camera" plugin to app.json (its cameraPermission text is
// already in ios.infoPlist), then set `camera` below to
//   { request: async () => { const p = await Camera.requestCameraPermissionsAsync();
//       return { granted: p.granted, canAskAgain: p.canAskAgain }; } }
// and make CameraScanner render expo-camera's <CameraView barcodeScannerSettings={{
// barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => onCode(data)} />.
// Until then the Scan screen says the camera isn't in this build and offers the typed link.
import type { CameraAccess } from "@/lib/scan";

export const camera: CameraAccess | null = null;

/** Draws the camera and calls onCode with each QR code it reads. Nothing until a camera package is added. */
export function CameraScanner({ onCode }: { onCode: (text: string) => void }) {
  void onCode;
  return null;
}
