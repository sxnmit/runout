import { Screen } from "@/components/screen";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// Placeholder for news from the venues and leagues a player follows.
export default function News() {
  return (
    <Screen>
      <Text variant="h1">News</Text>
      <Card>
        <CardHeader>
          <CardTitle>Nothing yet</CardTitle>
          <CardDescription>Results and news from the venues and leagues you follow will show here.</CardDescription>
        </CardHeader>
      </Card>
    </Screen>
  );
}
