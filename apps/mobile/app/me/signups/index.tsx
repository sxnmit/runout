import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /me/signups: the sign-ups made on this phone (lib/signup-codes.ts).
// Placeholder from the phone app foundation: the slice that builds this screen owns this folder
// and replaces the file. Other screens link here by path only (router.push("/...")).
export default function MySignUpsScreen() {
  return (
    <Screen>
      <Text variant="h1">My sign-ups</Text>
      <Card>
        <CardHeader>
          <CardTitle>Your sign-ups will show here</CardTitle>
        </CardHeader>
      </Card>
    </Screen>
  );
}
