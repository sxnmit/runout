import { Screen } from "@/components/screen";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

// /leagues/team/join#<code>: a league team invite. Placeholder until the leagues screens. The
// invite code is in the link's fragment, which the web page reads; the app screen will need
// it passed through when it is built.
export default function JoinTeam() {
  return (
    <Screen>
      <Text variant="h1">Join a team</Text>
      <Card>
        <CardHeader>
          <CardTitle>League invites open here soon</CardTitle>
          <CardDescription>For now, open the invite link in a browser.</CardDescription>
        </CardHeader>
      </Card>
    </Screen>
  );
}
