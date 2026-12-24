// One hall in the finder's list, as the web finder's card: name, address, distance, open now,
// tables, upcoming events. Tapping opens the hall's page.
import { formatDistance } from "@runout/domain/venue-finder";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Badge } from "@/components/ui/badge";
import { awayText, tablesText } from "./format.ts";

export function HallRow({ hall }: { hall: FinderResult }) {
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
      className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent"
    >
      <View className="flex-1 gap-1">
        <Text variant="h3" numberOfLines={2}>
          {hall.name}
        </Text>
        <Text variant="muted" numberOfLines={1}>
          {hall.addressLine}, {hall.city}
        </Text>
        <View className="flex-row flex-wrap items-center gap-2 pt-1">
          <Badge variant={hall.openNow ? "ok" : "outline"}>
            <Text>{hall.openNow ? "Open now" : "Closed now"}</Text>
          </Badge>
          {facts.map((f) => (
            <Text key={f} variant="caption">
              {f}
            </Text>
          ))}
        </View>
      </View>
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}
