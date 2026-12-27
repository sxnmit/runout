// The four tabs. Expo Router's headless tabs, drawn with kit classes, so the bar matches the
// screens and needs no colour values in code.
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { CalendarDays, House, Trophy, UserRound, type LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const TABS = [
  { name: "index", href: "/", label: "Home", icon: House },
  { name: "events", href: "/events", label: "Events", icon: CalendarDays },
  // Play (rankings and practice) took the News tab's place: News had nothing to show (audit Dec 27).
  { name: "play", href: "/play", label: "Play", icon: Trophy },
  { name: "me", href: "/me", label: "Me", icon: UserRound },
] as const;

// TabTrigger (asChild) passes isFocused and the press handlers in.
type TabButtonProps = React.ComponentProps<typeof Pressable> & { isFocused?: boolean; label: string; icon: LucideIcon };

function TabButton({ isFocused, label, icon, ...props }: TabButtonProps) {
  return (
    <Pressable {...props} role="tab" aria-selected={isFocused} className="min-h-12 flex-1 items-center justify-center gap-1 py-2">
      <Icon as={icon} size={22} className={cn(isFocused ? "text-primary" : "text-muted-foreground")} />
      <Text className={cn("text-caption", isFocused ? "font-semibold text-primary" : "text-muted-foreground")}>{label}</Text>
    </Pressable>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs>
      <TabSlot />
      <TabList asChild>
        <View role="tablist" className="flex-row border-t border-border bg-card" style={{ paddingBottom: insets.bottom }}>
          {TABS.map((tab) => (
            <TabTrigger key={tab.name} name={tab.name} href={tab.href} asChild>
              <TabButton label={tab.label} icon={tab.icon} />
            </TabTrigger>
          ))}
        </View>
      </TabList>
    </Tabs>
  );
}
