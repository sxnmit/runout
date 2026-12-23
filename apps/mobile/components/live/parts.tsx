// Small pieces the event screen's tabs share: lives as pool balls, list rows, a tab bar, a banner.
import { Pressable, View } from "react-native";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { Banner as BannerData, Tab } from "./model";

// Whole class names, so Tailwind finds them: the true pool ball colours, 1 to 8.
const BALL = ["bg-ball-1", "bg-ball-2", "bg-ball-3", "bg-ball-4", "bg-ball-5", "bg-ball-6", "bg-ball-7", "bg-ball-8"];

/** Lives as balls with the number beside them, so nobody counts dots (design audit D20). */
export function Lives({ lives }: { lives: number }) {
  const shown = lives > 6 ? 1 : Math.min(lives, 6);
  return (
    <View className="flex-row items-center gap-1" accessible accessibilityLabel={`${lives} ${lives === 1 ? "life" : "lives"}`}>
      {Array.from({ length: shown }, (_, i) => (
        <View key={i} className={`h-3 w-3 rounded-full border border-ball-ring ${BALL[i % BALL.length]}`} />
      ))}
      <Text className="text-small">{lives}</Text>
    </View>
  );
}

/** One line of a list: 44 px tall at least, a rule under every row but the last. */
export function Row({ last, children, className }: { last: boolean; children: React.ReactNode; className?: string }) {
  return <View className={cn("min-h-11 flex-row items-center justify-between gap-3 py-2", !last && "border-b border-border", className)}>{children}</View>;
}

/** A titled card of rows. */
export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <Text variant="label" className="text-muted-foreground">
          {title}
        </Text>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function Empty({ text }: { text: string }) {
  return <Text className="py-6 text-center text-muted-foreground">{text}</Text>;
}

const BANNER_TONE: Record<BannerData["kind"], string> = {
  cancelled: "border-status-danger",
  finished: "border-status-ok",
  ended: "border-status-ok",
  quiet: "border-status-caution",
  offline: "border-status-caution",
};

/** An event-wide notice. Screen readers hear it as a status when it appears. */
export function Banner({ banner }: { banner: BannerData }) {
  return (
    <View className={cn("gap-1 rounded-box border-2 bg-card px-4 py-3", BANNER_TONE[banner.kind])} accessibilityRole="summary" accessibilityLiveRegion="polite">
      <Text className="font-semibold">{banner.title}</Text>
      {banner.body.map((line) => (
        <Text key={line} variant="muted">
          {line}
        </Text>
      ))}
    </View>
  );
}

/** The four live tabs as one row of segments (React Native Reusables' Tabs needs a package this app doesn't have). */
export function TabBar({ tabs, value, onChange }: { tabs: { id: Tab; label: string }[]; value: Tab; onChange: (tab: Tab) => void }) {
  return (
    <View className="flex-row gap-1 rounded-control bg-raised p-1" role="tablist">
      {tabs.map((tab) => {
        const on = tab.id === value;
        return (
          <Pressable
            key={tab.id}
            role="tab"
            aria-selected={on}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(tab.id)}
            className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-1", on && "bg-card border border-border")}
          >
            <Text className={cn("text-small font-semibold", on ? "text-foreground" : "text-muted-foreground")}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
