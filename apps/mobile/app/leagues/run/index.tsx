// /leagues/run: the leagues this phone may run for the signed-in account (docs/decisions/0043).
// Only device keys that Get my events back handed this phone, for this account, list here.
// Signed out: a Sign in card and nothing else.
import { router, type Href } from "expo-router";
import { Pressable, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { DEVICES_PATH, NEW_LEAGUE_PATH, runLeaguePath } from "@/components/leagues/operator";
import { Notice } from "@/components/leagues/parts";
import { useRunnable } from "@/components/leagues/use-operator";

export default function LeaguesYouRun() {
  const { account, leagues } = useRunnable();
  if (account === undefined || (account && leagues === null)) {
    return (
      <Screen>
        <Notice title="Loading your leagues" />
      </Screen>
    );
  }
  if (!account) {
    return (
      <Screen>
        <Text variant="h1">Leagues you run</Text>
        <Card>
          <CardHeader>
            <CardTitle>Sign in to run a league</CardTitle>
            <CardDescription>Leagues you run are linked to your account. Sign in, then get them back on this phone.</CardDescription>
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
  const list = leagues ?? [];
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Leagues you run</Text>
        <Text variant="muted">Seasons, schedules, results and playoffs, from this phone.</Text>
      </View>
      {list.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No leagues on this phone yet</CardTitle>
            <CardDescription>Run a league you made in a browser here: link it to your account there, then tap Get my events back on this phone. Or make a new one.</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button variant="outline" onPress={() => router.push(DEVICES_PATH as Href)}>
              <Text>Get my events back</Text>
            </Button>
          </CardFooter>
        </Card>
      ) : (
        <Card>
          <CardContent className="gap-1">
            {list.map((l) => (
              <Pressable
                key={l.leagueId}
                role="link"
                aria-label={`Run ${l.leagueName || "this league"}`}
                onPress={() => router.push(runLeaguePath(l.leagueId) as Href)}
                className="min-h-11 flex-row items-center justify-between gap-3 rounded-control py-2 active:bg-accent"
              >
                <Text className="flex-1 text-body font-semibold">{l.leagueName || "League"}</Text>
                <Text variant="caption">Run it</Text>
              </Pressable>
            ))}
          </CardContent>
        </Card>
      )}
      <Button onPress={() => router.push(NEW_LEAGUE_PATH as Href)}>
        <Text>Make a new league</Text>
      </Button>
    </Screen>
  );
}
