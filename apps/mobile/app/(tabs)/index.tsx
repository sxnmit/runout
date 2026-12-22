import { router } from "expo-router";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// Placeholder: the player home (tonight's events near you, your sign-ups) is built on this.
export default function Home() {
  return (
    <Screen>
      <Text variant="h1">Runout</Text>
      <Card>
        <CardHeader>
          <CardTitle>Tonight</CardTitle>
          <CardDescription>Your sign-ups and events near you will show here.</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button onPress={() => router.navigate("/events")}>
            <Text>Find an event</Text>
          </Button>
        </CardFooter>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Follow a live event</CardTitle>
        </CardHeader>
        <CardContent>
          <Text variant="muted">Open a live link from a director, or paste it on the Events tab.</Text>
        </CardContent>
      </Card>
    </Screen>
  );
}
