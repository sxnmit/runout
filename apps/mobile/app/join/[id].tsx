import { useLocalSearchParams } from "expo-router";
import { Screen } from "@/components/screen";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { LINK_HOST } from "@/lib/links";

// /join/<event id>: where the sign-up QR code points. Placeholder until the sign-up screen.
export default function Join() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <Text variant="h1">Sign up</Text>
      <Card>
        <CardHeader>
          <CardTitle>Signing up in the app is coming</CardTitle>
          <CardDescription>For now, sign up on the web page: {`https://${LINK_HOST}/join/${id ?? ""}`}</CardDescription>
        </CardHeader>
      </Card>
    </Screen>
  );
}
