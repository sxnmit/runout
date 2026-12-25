// The Memberships card on a hall's page (app/venues/[id].tsx): My memberships opens the person's
// list in the app; a hall with plans on Runout also gets Plans on the web, where joining is for
// now (no checkout in the app). Kept out of the hall screen so its taps can be tested.
import { useRouter } from "expo-router";
import { ExternalLink } from "lucide-react-native";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";

/** The web page with a hall's plans. */
export const plansPath = (venueAccountId: string) => `/memberships/venue/${encodeURIComponent(venueAccountId)}`;

export function HallMemberships({ venueAccountId, openWeb }: { venueAccountId: string | null; openWeb: (path: string) => void }) {
  const router = useRouter();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Memberships</CardTitle>
      </CardHeader>
      <CardContent className="gap-3">
        <Text variant="muted" className="text-muted-foreground">
          {venueAccountId
            ? "Joining a plan is on the Runout website for now. The memberships you have are in the app."
            : "This hall has no membership plans on Runout yet. The memberships you have elsewhere are in the app."}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Button variant="outline" onPress={() => router.push(ME_ROUTES.memberships as never)}>
            <Text>My memberships</Text>
          </Button>
          {venueAccountId ? (
            <Button variant="outline" onPress={() => openWeb(plansPath(venueAccountId))}>
              <Icon as={ExternalLink} size={18} />
              <Text>Plans on the web</Text>
            </Button>
          ) : null}
        </View>
      </CardContent>
    </Card>
  );
}
