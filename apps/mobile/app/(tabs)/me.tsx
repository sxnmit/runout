import type { MyVenuesReply } from "@runout/api/contract";
import { Link, router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { LinkRow } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { LinkOffer } from "@/components/signups/link-offer";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { meView } from "@/lib/account";
import type { ApiCall } from "@/lib/api";
import { useAccount } from "@/lib/use-account";
import { useSession } from "@/lib/use-session";
import { venueEntry } from "@/lib/venue/entry";
import { venueModeOn } from "@/lib/venue/flag";
import { floorClient } from "@/lib/venue/use-floor";

/** The Venue staff row's venues read, for the account it was read for. */
type VenuesRead = { email: string | null; call: ApiCall<MyVenuesReply> };

// Venue staff mode (POS2): one row, only in a build with the flag on and only for an account
// on a venue's staff. The read happens only in such a build.
function useVenueEntry(session: ReturnType<typeof useSession>) {
  const flagOn = venueModeOn();
  const signedIn = session.status === "in";
  const email = session.status === "in" ? session.email : null;
  const [read, setRead] = useState<VenuesRead | null>(null);
  useEffect(() => {
    if (!flagOn || !signedIn) return;
    let live = true;
    floorClient.myVenues().then((call) => {
      if (live) setRead({ email, call });
    });
    return () => {
      live = false;
    };
  }, [flagOn, signedIn, email]);
  // A read made for another account (signed out and in again) counts as no read.
  return venueEntry({ flagOn, signedIn, venues: read && read.email === email ? read.call : null });
}

// The Me tab (PH7): signed out it offers Sign in and Create account; signed in it shows the
// name and links to My sign-ups, Account and Settings. Delete is on Account, two taps from
// here (Apple 5.1.1(v)). What it shows comes from meView in lib/account.ts. Below the card,
// the Run an event row (DMS1) opens the director area.
export default function Me() {
  const { state, reload } = useAccount();
  const view = meView(state);
  const session = useSession();
  const venue = useVenueEntry(session);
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
      {venue.show && (
        <Button variant="outline" className="justify-between" onPress={() => router.push(venue.path)}>
          <Text>{venue.label}</Text>
        </Button>
      )}
    </Screen>
  );
}
