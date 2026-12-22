import { useLocalSearchParams } from "expo-router";
import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /signup/<event id>: sign up for an event or join its waiting list.
// Placeholder from the phone app foundation: the slice that builds this screen owns this folder
// and replaces the file. Other screens link here by path only (router.push("/...")).
export default function SignUpScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <Text variant="h1">Sign up</Text>
      <Card>
        <CardHeader>
          <CardTitle>Signing up in the app is coming</CardTitle>
          {id ? <Text variant="muted">Event {id}</Text> : null}
        </CardHeader>
      </Card>
    </Screen>
  );
}
