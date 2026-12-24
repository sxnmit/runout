// The four tabs. Expo Router's headless tabs, drawn with kit classes, so the bar matches the
// screens and needs no colour values in code. v1 look (Dec 24): the bar sits on the ground with
// a hairline on top; the current tab has a short yellow bar on that edge, a yellow icon and an
// ink label, the same as the web director's tab bar.
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { CalendarDays, House, Newspaper, UserRound, type LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const TABS = [
  { name: "index", href: "/", label: "Home", icon: House },
  { name: "events", href: "/events", label: "Events", icon: CalendarDays },
  { name: "news", href: "/news", label: "News", icon: Newspaper },
  { name: "me", href: "/me", label: "Me", icon: UserRound },
] as const;

// TabTrigger (asChild) passes isFocused and the press handlers in.
type TabButtonProps = React.ComponentProps<typeof Pressable> & { isFocused?: boolean; label: string; icon: LucideIcon };

function TabButton({ isFocused, label, icon, ...props }: TabButtonProps) {
  return (
    <Pressable {...props} role="tab" aria-selected={isFocused} className="min-h-12 flex-1 items-center justify-center gap-1 py-2">
      <View className={cn("absolute top-0 h-0.5 w-8 rounded-full", isFocused ? "bg-primary" : "bg-transparent")} />
      <Icon as={icon} size={22} className={cn(isFocused ? "text-primary" : "text-muted-foreground")} />
      <Text className={cn("text-caption", isFocused ? "font-bold text-foreground" : "font-medium text-muted-foreground")}>{label}</Text>
    </Pressable>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs>
      <TabSlot />
      <TabList asChild>
        <View role="tablist" className="flex-row border-t border-border bg-background" style={{ paddingBottom: insets.bottom }}>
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
