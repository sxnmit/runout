// One upcoming event in the Events tab: what, when (the hall's clock; a Runout event with only a
// day says so), where, and for a Runout event its entry fee and spots left. Tapping opens the Runout event, or the hall when the
// posted event isn't on Runout.
import { formatDistance } from "@runout/domain/venue-finder";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import { hallEventTime, kindText } from "@runout/api/hall-events-view";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Badge } from "./badge";
import { awayText, feeText, rowTarget, spotsText, type Spots } from "./format.ts";

export function EventRow({ event, spots }: { event: UpcomingEvent; spots?: Spots | null }) {
  const live = spots ?? event.runout;
  const spot = live ? spotsText(live) : null;
  const where = [event.hall.name, event.hall.distanceKm !== null ? awayText(formatDistance(event.hall.distanceKm)) : event.hall.city].join(" · ");
  const time = hallEventTime(event, event.hall.timezone);
  const label = [event.title, time, where, event.runout ? feeText(event.runout.entryFee) : null, spot?.text].filter(Boolean).join(", ");
  return (
    <Pressable
      role="link"
      accessibilityLabel={label}
      accessibilityHint={event.eventId ? "Opens the event" : "Opens the hall"}
      onPress={() => router.push(rowTarget(event) as never)}
      className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent"
    >
      <View className="w-20">
        <Text className="text-small font-semibold">{time}</Text>
      </View>
      <View className="flex-1 gap-1">
        <Text variant="h3" numberOfLines={2}>
          {event.title}
        </Text>
        <Text variant="muted" numberOfLines={1}>
          {where}
        </Text>
        {event.runout || spot ? (
          <View className="flex-row flex-wrap gap-2 pt-1">
            {event.runout ? <Badge variant="outline"><Text>{feeText(event.runout.entryFee)}</Text></Badge> : null}
            {spot ? (
              <Badge variant={spot.tone === "muted" ? "outline" : spot.tone}>
                <Text>{spot.text}</Text>
              </Badge>
            ) : null}
          </View>
        ) : event.kind === "posted" && !event.eventId ? (
          <Text variant="caption">{kindText(event)}</Text>
        ) : null}
      </View>
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}
