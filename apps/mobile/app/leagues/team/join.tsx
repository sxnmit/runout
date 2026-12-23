// /leagues/team/join#<code>: a league team invite. The code rides in the link's fragment,
// which Expo Router never puts in route params, so this reads the whole opened address with
// expo-linking and passes it through inviteCodeFrom. PL8 (tests/pl8-contract.md, lines 1, 2).
import * as Linking from "expo-linking";
import { router, type Href } from "expo-router";
import { Screen } from "@/components/screen";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { joinTeam } from "@/components/leagues/calls";
import { inviteCodeFrom } from "@/components/leagues/invite";
import { JoinForm } from "@/components/leagues/join-form";

export default function JoinTeam() {
  const opened = Linking.useLinkingURL();
  const code = opened ? inviteCodeFrom(opened) : null;
  return (
    <Screen>
      <Text variant="h1">Join a team</Text>
      <Card>
        <CardHeader>
          <CardTitle>{code ? "You were invited to a team" : "Join with a code"}</CardTitle>
          <CardDescription>
            {code
              ? "Add your name and phone to go on the roster."
              : "Paste the invite link or the join code your captain sent, then add your name and phone."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* key: a second invite opened while this screen is up starts a fresh form with its code. */}
          <JoinForm key={code ?? "none"} code={code} join={(form) => joinTeam(appLeagueDeps(), form)} onJoined={(path) => router.replace(path as Href)} />
        </CardContent>
      </Card>
      <Text variant="caption">Joining needs no account. This phone keeps your leave code, so you can leave the team from here later.</Text>
    </Screen>
  );
}
