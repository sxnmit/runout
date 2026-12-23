// POS2: venue staff screens only exist in a build with EXPO_PUBLIC_VENUE_MODE on (off in the
// store build). A /venue link opened in any other build shows this instead.
import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { MESSAGES } from "@/lib/api";
import { venueModeOn } from "@/lib/venue/flag";

export function VenueGate({ children }: { children: React.ReactNode }) {
  if (venueModeOn()) return <>{children}</>;
  return (
    <Screen>
      <Text variant="h1">Venue staff</Text>
      <Card>
        <CardHeader>
          <CardTitle>{MESSAGES["use-legacy"]}</CardTitle>
        </CardHeader>
      </Card>
    </Screen>
  );
}
