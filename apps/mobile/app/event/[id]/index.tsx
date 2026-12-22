import { useLocalSearchParams } from "expo-router";
import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /event/<event id>: an event's info, sign-up state and live tabs.
// Placeholder from the phone app foundation: the slice that builds this screen owns this folder
// and replaces the file. Other screens link here by path only (router.push("/...")).
export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <Text variant="h1">Event</Text>
      <Card>
        <CardHeader>
          <CardTitle>The event screen is coming</CardTitle>
          {id ? <Text variant="muted">Event {id}</Text> : null}
        </CardHeader>
      </Card>
    </Screen>
  );
}
