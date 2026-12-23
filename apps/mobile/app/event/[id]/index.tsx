import { useLocalSearchParams } from "expo-router";
import { EventView } from "@/components/live/event-view";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";

// /event/<event id>: an event's info and sign-up state, then its live tabs (Draw, Standings,
// Tables, Payouts), kept up to date while the app is on screen. Built in components/live.
export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      {/* key: another event's screen starts fresh, never with this one's copy. */}
      {id ? <EventView key={id} id={id} /> : <Text variant="muted">No event was given.</Text>}
    </Screen>
  );
}
