// What an operator screen shows before its tools (docs/decisions/0043 D-P02, D-P05): loading,
// a Sign in card when nobody is signed in, "this phone doesn't run this league" when no key is
// held for this account, and the key-stopped card. None of them reads anything with a key.
import { router, type Href } from "expo-router";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { DEVICES_PATH, RUN_HOME } from "./operator.ts";
import { KeyStopped } from "./operator-tools.tsx";
import { Notice } from "./parts.tsx";
import type { Access } from "./use-operator.ts";

/** The screen to show instead of the tools, or null when the tools can show. */
export function gateScreen(access: Access, stopped: boolean, forget: () => Promise<void>): React.ReactNode {
  if (access.state === "loading") {
    return (
      <Screen>
        <Notice title="Loading the league" />
      </Screen>
    );
  }
  if (access.state === "signed-out") {
    return (
      <Screen>
        <Text variant="h1">Run your league</Text>
        <Card>
          <CardHeader>
            <CardTitle>Sign in to run this league</CardTitle>
            <CardDescription>Only the account the league is linked to can run it from this phone.</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button onPress={() => router.push("/account/sign-in" as Href)}>
              <Text>Sign in</Text>
            </Button>
          </CardFooter>
        </Card>
      </Screen>
    );
  }
  if (access.state === "none") {
    return (
      <Screen>
        <Text variant="h1">Run your league</Text>
        <Card>
          <CardHeader>
            <CardTitle>This phone doesn&apos;t run this league</CardTitle>
            <CardDescription>If the league is linked to your account, Get my events back gives this phone its own key for it.</CardDescription>
          </CardHeader>
          <CardFooter className="flex-wrap">
            <Button onPress={() => router.push(DEVICES_PATH as Href)}>
              <Text>Get my events back</Text>
            </Button>
            <Button variant="ghost" onPress={() => router.replace(RUN_HOME as Href)}>
              <Text>Leagues you run</Text>
            </Button>
          </CardFooter>
        </Card>
      </Screen>
    );
  }
  if (stopped) {
    return (
      <Screen>
        <Text variant="h1">{access.held.leagueName || "Run your league"}</Text>
        <KeyStopped
          onRecover={() => router.push(DEVICES_PATH as Href)}
          onForget={() => {
            void forget().then(() => router.replace(RUN_HOME as Href));
          }}
        />
      </Screen>
    );
  }
  return null;
}
