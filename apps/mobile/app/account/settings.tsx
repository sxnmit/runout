import Constants from "expo-constants";
import { ExternalLink } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { BackButton, openPage } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { appVersion, settingsRows } from "@/lib/account";

// /account/settings (PH7): Support, Privacy policy, Terms and the app version. Privacy and
// terms open Runout's web pages in the in-app browser. Reachable signed in or out.
export default function SettingsScreen() {
  const rows = settingsRows(appVersion(Constants.expoConfig));
  return (
    <Screen>
      <BackButton />
      <Text variant="h1">Settings</Text>
      <Card className="py-0">
        {rows.map((row, i) => {
          const body = (
            <View className="flex-1 gap-0.5">
              <Text className="font-semibold">{row.label}</Text>
              {row.value ? <Text variant="muted">{row.value}</Text> : null}
            </View>
          );
          const className = `min-h-12 flex-row items-center gap-3 px-4 py-3 ${i > 0 ? "border-t border-border" : ""}`;
          return row.url ? (
            <Pressable key={row.key} role="link" className={`${className} active:bg-accent`} onPress={() => void openPage(row.url as string)}>
              {body}
              <Icon as={ExternalLink} size={18} className="text-muted-foreground" />
            </Pressable>
          ) : (
            <View key={row.key} className={className}>
              {body}
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}
