import { ActivityIndicator, View } from "react-native";
import { LinkRow } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { LinkOffer } from "@/components/signups/link-offer";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { meView } from "@/lib/account";
import { useAccount } from "@/lib/use-account";

// The Me tab (PH7): signed out it offers Sign in and Create account; signed in it shows the
// name and links to My sign-ups, Account and Settings. Delete is on Account, two taps from
// here (Apple 5.1.1(v)). What it shows comes from meView in lib/account.ts.
export default function Me() {
  const { state, reload } = useAccount();
  const view = meView(state);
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
    </Screen>
  );
}
