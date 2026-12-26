import { Link } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { ActivityIndicator, Pressable, View } from "react-native";
import { LinkRow } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { LinkOffer } from "@/components/signups/link-offer";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { meView } from "@/lib/account";
import { HALL_REQUESTS_SCREEN } from "@/lib/director/event-hall";
import { useRunsAHall } from "@/lib/director/use-runs-hall";
import { HALL_ROUTES } from "@/lib/hall-tools/common";
import { useHallEntry } from "@/lib/hall-tools/use-hall-entry";
import { useAccount } from "@/lib/use-account";

// The Me tab (PH7): signed out it offers Sign in and Create account; signed in it shows the
// name and links to My sign-ups, Account and Settings. Delete is on Account, two taps from
// here (Apple 5.1.1(v)). What it shows comes from meView in lib/account.ts. Below the card,
// for an account that owns or manages a hall, a row opens the events asking to play there
// (decision 0050), and the Run an event row (DMS1) opens the director area. Your venues (hall tools) shows only to
// someone with a venue, a hall page or a venue invite waiting here (lib/hall-tools/use-hall-entry.ts).
export default function Me() {
  const { state, reload } = useAccount();
  const view = meView(state);
  const runsAHall = useRunsAHall();
  const halls = useHallEntry(state);
  return (
    <Screen>
      <Text variant="h1">Me</Text>
      <Card className="pb-0">
        <CardHeader>
          <CardTitle>{view.heading === "Me" ? (view.signedIn ? "Your account" : "Your Runout account") : view.heading}</CardTitle>
          {view.detail ? <CardDescription>{view.detail}</CardDescription> : null}
          {state.kind === "loading" ? <ActivityIndicator accessibilityLabel="Checking your sign-in" /> : null}
        </CardHeader>
        {state.kind === "error" ? (
          <View className="px-4">
            <Button variant="outline" onPress={() => void reload()}>
              <Text>Try again</Text>
            </Button>
          </View>
        ) : null}
        <View>
          {view.links.map((l) => (
            <LinkRow key={l.href} label={l.label} href={l.href} />
          ))}
        </View>
      </Card>
      <LinkOffer account={state} onLinked={reload} />
      {/* Decision 0050: a hall's owner or manager answers the events asking to play there. */}
      {view.signedIn && runsAHall ? (
        <Link href={HALL_REQUESTS_SCREEN} asChild>
          <Pressable role="button" className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent">
            <View className="flex-1 gap-1">
              <Text variant="h3">Events asking to play at your hall</Text>
              <Text variant="muted">Accept or turn down the events directors want to run at your hall.</Text>
            </View>
            <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
          </Pressable>
        </Link>
      ) : null}
      {halls.show ? (
        <Link href={HALL_ROUTES.hub as never} asChild>
          <Pressable role="button" className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent">
            <View className="flex-1 gap-1">
              <Text variant="h3">Your venues</Text>
              <Text variant="muted">{halls.invited ? "A venue invited you to its staff." : "Staff, memberships and your hall pages."}</Text>
            </View>
            <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
          </Pressable>
        </Link>
      ) : null}
      {/* The director area (DMS1): events this phone runs. */}
      <Link href="/director" asChild>
        <Pressable role="button" className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent">
          <View className="flex-1 gap-1">
            <Text variant="h3">Run an event</Text>
            <Text variant="muted">Events you direct from this phone, and director links.</Text>
          </View>
          <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
        </Pressable>
      </Link>
    </Screen>
  );
}
