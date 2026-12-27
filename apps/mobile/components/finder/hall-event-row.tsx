// One row of a hall's upcoming list on the hall screen (/venues/<id>): the hall's one list, the
// same as the web hall page's. Each row says its kind (a Runout event at the hall, or posted by
// the hall) in the shared words of @runout/api/hall-events-view. A Runout event (or a post
// that links one) opens its event screen, where players sign up; a plain post doesn't open.
import { hallEventWhen, kindText, runoutAction } from "@runout/api/hall-events-view";
import type { VenueEvent } from "@runout/api/venue-finder-contract";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Badge } from "./badge";

/** Where a row opens: a Runout event's screen, or nowhere for a plain post. */
export const hallEventTarget = (e: Pick<VenueEvent, "eventId">): string | null => (e.eventId ? `/event/${encodeURIComponent(e.eventId)}` : null);

/** What the row says out loud. */
export const hallEventLabel = (e: VenueEvent, timezone: string): string => [e.title, kindText(e), hallEventWhen(e, timezone), e.note || null].filter(Boolean).join(", ");

export function HallEventRow({ event: e, timezone }: { event: VenueEvent; timezone: string }) {
  const target = hallEventTarget(e);
  const body = (
    <View className="flex-1 gap-1">
      <Text variant="h3">{e.title}</Text>
      <View className="flex-row flex-wrap items-center gap-2">
        <Badge variant={e.kind === "runout" ? "default" : "outline"}>
          <Text>{kindText(e)}</Text>
        </Badge>
        <Text variant="muted">{hallEventWhen(e, timezone)}</Text>
      </View>
      {e.note ? <Text variant="small">{e.note}</Text> : null}
    </View>
  );
  if (!target) {
    return (
      <View className="min-h-11 flex-row items-center" accessible accessibilityLabel={hallEventLabel(e, timezone)}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      role="link"
      accessibilityLabel={hallEventLabel(e, timezone)}
      accessibilityHint={e.kind === "runout" && !e.live ? "Opens the event, where you can sign up" : "Opens the event"}
      onPress={() => router.push(target as never)}
      className="min-h-11 flex-row items-center gap-2 rounded-control active:bg-accent"
    >
      {body}
      {e.kind === "runout" ? (
        <Text className="text-small font-semibold text-primary">{runoutAction(e)}</Text>
      ) : null}
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}
