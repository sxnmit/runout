import { Link } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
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
