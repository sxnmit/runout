// The first-open welcome (lib/welcome.ts): how to get into an event. Shows once, over Home
// only (a link that opened the app goes straight to its event), and asks for nothing.
import { router, usePathname } from "expo-router";
import { QrCode } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { deviceStore } from "@/lib/device-store";
import { createWelcome } from "@/lib/welcome";

const welcome = createWelcome(deviceStore());

export function WelcomeSheet() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (checked || pathname !== "/") return;
    let stopped = false;
    welcome.due().then((due) => {
      if (stopped) return;
      setChecked(true);
      if (!due) return;
      setOpen(true);
      welcome.seen();
    });
    return () => {
      stopped = true;
    };
  }, [pathname, checked]);

  const close = () => setOpen(false);

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-background/80" accessibilityLabel="Close the welcome" onPress={close} />
      <View className="gap-4 rounded-t-box border-t border-border bg-popover px-4 pt-6" style={{ paddingBottom: insets.bottom + 16 }}>
        <Icon as={QrCode} size={32} className="text-primary" />
        <Text variant="h2">Welcome to Runout</Text>
        <Text variant="lead">
          To follow or join an event, open the link the director sent you, or scan the QR code at the hall.
        </Text>
        <Button
          size="lg"
          onPress={() => {
            close();
            router.push("/scan");
          }}
        >
          <Text>Scan a code</Text>
        </Button>
        <Button variant="ghost" size="lg" onPress={close}>
          <Text>Not now</Text>
        </Button>
      </View>
    </Modal>
  );
}
