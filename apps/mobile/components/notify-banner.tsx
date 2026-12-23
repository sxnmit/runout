// "You won't be called to your table": shown on the event screen when the phone can't get
// table calls (the player said no to notifications, or turned them off in Settings). Checks
// again whenever the app comes back to the front, so turning them on in Settings hides it.
import { BellOff } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { push, pushNative } from "@/lib/push-device";

export function NotifyBanner(): React.ReactElement | null {
  const [shown, setShown] = useState(false);

  const check = useCallback(() => {
    push.bannerShown().then(setShown, () => setShown(false));
  }, []);

  useEffect(() => {
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => sub.remove();
  }, [check]);

  if (!shown) return null;
  return (
    <View role="alert" className="flex-row items-center gap-3 rounded-box border-2 border-status-caution bg-card px-4 py-3">
      <Icon as={BellOff} className="text-status-caution" size={20} />
      <View className="flex-1 gap-0.5">
        <Text className="font-semibold">You won't be called to your table</Text>
        <Text variant="muted">Turn on notifications for Runout to get a ping when your match is ready.</Text>
      </View>
      <Button variant="outline" size="sm" onPress={() => void pushNative.openSettings().catch(() => undefined)} accessibilityLabel="Open Settings to turn on notifications">
        <Text>Settings</Text>
      </Button>
    </View>
  );
}
