// A segmented control (React Native Reusables' Tabs list look, v1 look "segmented control track"):
// a raised track with the chosen segment on the card colour in ink and the rest muted. It scrolls
// sideways when the choices don't fit a phone, with a short fade at the right edge so a cut-off
// last choice reads as "more this way", not as a broken label. `kind` says what it is to screen readers: tabs that
// switch what the screen shows, or a radio group that picks a filter.
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

export type Segment<T> = { value: T; label: string };

/** The fade's steps, light to solid, left to right. */
const FADE = [0.12, 0.25, 0.4, 0.55, 0.7, 0.82, 0.92, 1];

export function Segmented<T>({
  segments,
  value,
  onChange,
  kind = "tabs",
  label,
  labelledBy,
  scroll = false,
}: {
  segments: Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  kind?: "tabs" | "radio";
  label?: string;
  labelledBy?: string;
  scroll?: boolean;
}) {
  const items = segments.map((s) => {
    const on = s.value === value;
    return (
      <Pressable
        key={s.label}
        role={kind === "tabs" ? "tab" : "radio"}
        aria-selected={kind === "tabs" ? on : undefined}
        aria-checked={kind === "radio" ? on : undefined}
        accessibilityState={kind === "tabs" ? { selected: on } : { checked: on }}
        onPress={() => onChange(s.value)}
        className={cn("min-h-11 items-center justify-center rounded-full px-4", !scroll && "flex-1", on ? "bg-card" : "active:bg-card")}
      >
        <Text numberOfLines={1} className={cn("text-small", on ? "font-bold text-foreground" : "font-semibold text-muted-foreground")}>
          {s.label}
        </Text>
      </Pressable>
    );
  });
  const role = kind === "tabs" ? "tablist" : "radiogroup";
  if (scroll) {
    return (
      <View className="overflow-hidden rounded-full bg-raised">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          role={role}
          aria-label={label}
          aria-labelledby={labelledBy}
          className="grow-0"
          contentContainerClassName="gap-1 py-1 pl-1 pr-12"
        >
          {items}
        </ScrollView>
        {/* The fade: eight steps of the track's own colour over the last 48 px, read by sight only.
            Review 2 found three steps over 24 px too short to read as a fade. */}
        <View className="absolute bottom-0 right-0 top-0 flex-row" pointerEvents="none" aria-hidden>
          {FADE.map((o) => (
            <View key={o} className="w-1.5 bg-raised" style={{ opacity: o }} />
          ))}
        </View>
      </View>
    );
  }
  return (
    <View role={role} aria-label={label} aria-labelledby={labelledBy} className="flex-row gap-1 rounded-full bg-raised p-1">
      {items}
    </View>
  );
}
