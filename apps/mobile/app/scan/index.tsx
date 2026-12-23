// /scan: open an event by scanning its QR code, or by typing its link. The camera is asked
// for only after a tap on Scan (the reason text is in app.json). A code that isn't Runout's
// says so and opens nothing; a denial leaves a Settings button and the typed link.
import { router } from "expo-router";
import { Camera, ScanLine } from "lucide-react-native";
import { useRef, useState } from "react";
import { Linking, View } from "react-native";
import { CameraScanner, camera } from "@/components/scan/camera";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { typedPath } from "@/lib/links";
import { codeRead, tapScan, type Step } from "@/lib/scan";

export default function Scan() {
  const [step, setStep] = useState<Step>({ step: "ready" });
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState<string | null>(null);
  // The camera reports the same code many times a second; open it once.
  const opened = useRef(false);

  const onCode = (text: string) => {
    if (opened.current) return;
    const result = codeRead(text);
    if ("open" in result) {
      opened.current = true;
      router.replace(result.open as never);
    } else setStep(result.step);
  };

  const openTyped = () => {
    const path = typedPath(typed);
    if (!path) {
      setTypedError("That isn't a Runout link or event id.");
      return;
    }
    setTypedError(null);
    router.push(path as never);
  };

  return (
    <Screen>
      <Text variant="h1">Scan a code</Text>
      {step.step === "scanning" ? (
        <Card className="overflow-hidden">
          <CameraScanner onCode={onCode} />
          <CardContent className="gap-2 pt-4">
            {step.notice ? (
              <Text role="alert" className="text-destructive font-semibold">
                {step.notice}
              </Text>
            ) : (
              <Text variant="muted">Point the camera at the event's QR code.</Text>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{step.step === "denied" ? "Camera is off for Runout" : "The event's QR code"}</CardTitle>
            <CardDescription>
              {step.step === "denied"
                ? step.canAskAgain
                  ? "Runout needs the camera to scan. Ask again, turn it on in Settings, or type the link below."
                  : "Turn on the camera for Runout in Settings to scan, or type the link below."
                : step.step === "no-camera"
                  ? "This phone's camera can't scan right now. Type the link below instead."
                  : "Directors put a QR code on the sign-up sheet or the TV. Runout asks for the camera only when you tap Scan."}
            </CardDescription>
          </CardHeader>
          <CardContent className="gap-3">
            {step.step === "denied" ? (
              <Button size="lg" onPress={() => Linking.openSettings()}>
                <Text>Open Settings</Text>
              </Button>
            ) : null}
            {step.step === "ready" || step.step === "asking" || (step.step === "denied" && step.canAskAgain) ? (
              <Button
                size="lg"
                variant={step.step === "denied" ? "outline" : "default"}
                disabled={step.step === "asking"}
                onPress={() => tapScan(camera, setStep)}
              >
                <Icon
                  as={step.step === "asking" ? Camera : ScanLine}
                  className={step.step === "denied" ? "text-foreground" : "text-primary-foreground"}
                />
                <Text>{step.step === "denied" ? "Ask again" : "Scan"}</Text>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Or type the link</CardTitle>
          <CardDescription>Paste the director's link, or type the event id.</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Input
            accessibilityLabel="Event link or id"
            placeholder="Event link or id"
            autoCapitalize="none"
            autoCorrect={false}
            value={typed}
            onChangeText={(text) => {
              setTyped(text);
              setTypedError(null);
            }}
            onSubmitEditing={openTyped}
            returnKeyType="go"
          />
          {typedError ? (
            <Text role="alert" className="text-destructive text-small">
              {typedError}
            </Text>
          ) : null}
          <Button onPress={openTyped} disabled={!typed.trim()}>
            <Text>Open</Text>
          </Button>
        </CardContent>
      </Card>
      <View />
    </Screen>
  );
}
