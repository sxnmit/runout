// Small pieces the event screen's tabs share: lives as pool balls, list rows, a tab bar, a banner.
// The look itself (balls, tiles, empty states) is components/scoreboard.tsx, shared with the
// director's screens so the player and the director see one product.
import { Pressable, View } from "react-native";
import { Block, EmptyState, ListCard } from "@/components/pool/bits";
import { BallLives } from "@/components/scoreboard";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { Banner as BannerData, Tab } from "./model";

/** Lives as balls with the number beside them, so nobody counts dots (design audit D20). */
export function Lives({ lives }: { lives: number }) {
  return <BallLives lives={lives} />;
}

/** One line of a list: 44 px tall at least, a rule under every row but the last. */
export function Row({ last, children, className }: { last: boolean; children: React.ReactNode; className?: string }) {
  return <View className={cn("min-h-11 flex-row items-center justify-between gap-3 py-2", !last && "border-b border-border", className)}>{children}</View>;
}

/** A titled list of rows: an overline, then one card with hairlines between its rows. */
export function Section({ title, aside, children }: { title: string; aside?: string | null; children: React.ReactNode }) {
  return (
    <Block title={title} aside={aside}>
      <ListCard className="px-4 py-1">{children}</ListCard>
    </Block>
  );
}

/** Nothing to show yet: the table drawing, what's missing, and what happens next. */
export function Empty({ text, hint }: { text: string; hint?: string | null }) {
  return <EmptyState title={text} message={hint} />;
}

const BANNER_TONE: Record<BannerData["kind"], string> = {
  cancelled: "bg-status-danger",
  finished: "bg-primary",
  ended: "bg-primary",
  quiet: "bg-status-caution",
  offline: "bg-status-caution",
};

/** An event-wide notice. Screen readers hear it as a status when it appears. */
export function Banner({ banner }: { banner: BannerData }) {
  return (
    <View className="flex-row overflow-hidden rounded-box border border-border bg-card" accessibilityRole="summary" accessibilityLiveRegion="polite">
      <View className={cn("w-1", BANNER_TONE[banner.kind])} aria-hidden />
      <View className="shrink flex-1 gap-1 px-4 py-3">
        <Text className="text-body font-semibold">{banner.title}</Text>
        {banner.body.map((line) => (
          <Text key={line} variant="muted">
            {line}
          </Text>
        ))}
      </View>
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
            className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-1", on && "bg-card")}
          >
            <Text className={cn("text-small", on ? "font-bold text-foreground" : "font-medium text-muted-foreground")} numberOfLines={1}>
              {tab.label}
            </Text>
            <View className={cn("absolute bottom-1 h-0.5 w-6 rounded-full", on ? "bg-primary" : "bg-transparent")} aria-hidden />
          </Pressable>
        );
      })}
    </View>
  );
}
