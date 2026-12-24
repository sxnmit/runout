// One hall in the finder's list: name, address, distance, open now, tables, upcoming events.
// Rows sit in one list card with hairlines between them (v1 look); open or closed is plain text,
// green when open. Tapping opens the hall's page.
import { formatDistance } from "@runout/domain/venue-finder";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { awayText, tablesText } from "./format.ts";

export function HallRow({ hall, last = false }: { hall: FinderResult; last?: boolean }) {
  const facts = [
    hall.distanceKm !== null ? awayText(formatDistance(hall.distanceKm)) : null,
    tablesText(hall.tables) || null,
    hall.upcomingEvents > 0 ? (hall.upcomingEvents === 1 ? "1 upcoming event" : `${hall.upcomingEvents} upcoming events`) : null,
  ].filter((x): x is string => x !== null);
  const label = [hall.name, `${hall.addressLine}, ${hall.city}`, hall.openNow ? "Open now" : "Closed now", ...facts].join(", ");
  return (
    <Pressable
      role="link"
      accessibilityLabel={label}
      onPress={() => router.push(`/venues/${encodeURIComponent(hall.id)}` as never)}
      className={cn("min-h-16 flex-row items-center gap-3 px-4 py-3 active:bg-raised", !last && "border-b border-border")}
    >
      <View className="flex-1 gap-1">
        <Text variant="h3" numberOfLines={2}>
          {hall.name}
        </Text>
        <Text variant="muted" numberOfLines={1}>
          {hall.addressLine}, {hall.city}
        </Text>
        <Text className="text-small text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
          <Text className={cn("text-small font-semibold", hall.openNow ? "text-status-ok" : "text-muted-foreground")}>{hall.openNow ? "Open now" : "Closed"}</Text>
          {facts.map((f) => ` · ${f}`).join("")}
        </Text>
      </View>
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}
