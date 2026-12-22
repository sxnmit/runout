import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /venues: pool halls near you and their events.
// Placeholder from the phone app foundation: the slice that builds this screen owns this folder
// and replaces the file. Other screens link here by path only (router.push("/...")).
export default function HallsScreen() {
  return (
    <Screen>
      <Text variant="h1">Halls</Text>
      <Card>
        <CardHeader>
          <CardTitle>The hall finder is coming</CardTitle>
        </CardHeader>
      </Card>
    </Screen>
  );
}
