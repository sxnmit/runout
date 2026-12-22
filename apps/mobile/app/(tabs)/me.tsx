import { useState } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { authClient } from "@/lib/auth";
import { signOut } from "@/lib/auth-steps";
import { useSession } from "@/lib/use-session";

// Placeholder for the account screen. Sign-in itself comes with the accounts screens; this shows
// whether the auth client is set up and who is signed in.
export default function Me() {
  const session = useSession();
  const [message, setMessage] = useState<string | null>(null);
  const client = authClient();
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
    </Screen>
  );
}
