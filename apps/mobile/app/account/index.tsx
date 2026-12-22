import { Screen } from "@/components/screen";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /account: the signed-in person's account, profile and privacy settings.
// Placeholder from the phone app foundation: the slice that builds this screen owns this folder
// and replaces the file. Other screens link here by path only (router.push("/...")).
export default function AccountScreen() {
  return (
    <Screen>
      <Text variant="h1">Account</Text>
      <Card>
        <CardHeader>
          <CardTitle>Account settings are coming</CardTitle>
        </CardHeader>
      </Card>
    </Screen>
  );
}
