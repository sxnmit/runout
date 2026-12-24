// The header of every screen pushed on the root stack: one Back control on the kit's ground
// colour, below the status bar. React Native Reusables' Button (ghost, 44 px tall) with
// Lucide's ChevronLeft, so it matches the rest of the app and needs no colour in code.
// The screen's own h1 is its title, so the header shows none. v1 look (Dec 24): the chevron is
// the accent (it's what you press), the label ink at body size.
import { router } from "expo-router";
import { ChevronLeft, House } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { backTarget } from "@/lib/back";

/** The part of the stack's header props this uses: whether a screen sits underneath. */
type HeaderProps = { back?: unknown; navigation: { goBack(): void } };

export function StackHeader({ back, navigation }: HeaderProps) {
  const insets = useSafeAreaInsets();
  const target = backTarget(back != null);
  return (
    <View className="bg-background px-2" style={{ paddingTop: insets.top }}>
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        aria-label={target.kind === "back" ? "Back" : "Go to Home"}
        onPress={() => (target.kind === "back" ? navigation.goBack() : router.replace(target.href))}
      >
        <Icon as={target.kind === "back" ? ChevronLeft : House} size={22} className="text-primary" />
        <Text className="text-body">{target.label}</Text>
      </Button>
    </View>
  );
}
