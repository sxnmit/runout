import type { MyVenuesReply } from "@runout/api/contract";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { authClient } from "@/lib/auth";
import { signOut } from "@/lib/auth-steps";
import type { ApiCall } from "@/lib/api";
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

// Placeholder for the account screen. Sign-in itself comes with the accounts screens; this shows
// whether the auth client is set up and who is signed in.
export default function Me() {
  const session = useSession();
  const [message, setMessage] = useState<string | null>(null);
  const client = authClient();
  const venue = useVenueEntry(session);
  return (
    <Screen>
      <Text variant="h1">Me</Text>
      <Card>
        <CardHeader>
          <CardTitle>Your account</CardTitle>
          <CardDescription>
            {session.status === "off"
              ? "Sign-in isn't set up in this build."
              : session.status === "loading"
                ? "Checking your sign-in"
                : session.status === "in"
                  ? `Signed in${session.email ? ` as ${session.email}` : ""}.`
                  : "Not signed in. Signing in arrives with the account screens."}
          </CardDescription>
        </CardHeader>
        {message && (
          <CardContent>
            <Text variant="muted" aria-live="polite">
              {message}
            </Text>
          </CardContent>
        )}
        {session.status === "in" && client && (
          <CardFooter>
            <Button variant="outline" onPress={async () => setMessage((await signOut(client.auth)).message)}>
              <Text>Sign out</Text>
            </Button>
          </CardFooter>
        )}
      </Card>
      {venue.show && (
        <Button variant="outline" className="justify-between" onPress={() => router.push(venue.path)}>
          <Text>{venue.label}</Text>
        </Button>
      )}
    </Screen>
  );
}
