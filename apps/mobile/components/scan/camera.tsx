// The camera the Scan screen reads QR codes with (expo-camera). Behind this one file so the
// screen and lib/scan.ts never import a camera package directly.
//
// The permission is asked for only inside camera.request(), which the screen calls on the Scan
// tap. CameraScanner is drawn only once that answer is a yes, so nothing opens the camera
// before the tap. The reason text comes from the expo-camera plugin in app.json.
import { Camera, CameraView } from "expo-camera";
import { StyleSheet } from "react-native";
import { toPermission, type CameraAccess } from "@/lib/scan";

export const camera: CameraAccess = {
  request: async () => toPermission(await Camera.requestCameraPermissionsAsync()),
};

/** Draws the camera and calls onCode with each QR code it reads. QR codes only. */
export function CameraScanner({ onCode }: { onCode: (text: string) => void }) {
  return (
    <CameraView
      style={styles.view}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      onBarcodeScanned={({ data }) => onCode(data)}
      accessibilityLabel="Camera view for scanning the event's QR code"
    />
  );
}

const styles = StyleSheet.create({ view: { width: "100%", aspectRatio: 1 } });
