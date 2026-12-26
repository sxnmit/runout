// /leagues: My leagues. Signed in, the teams of the person's players (GET /api/v1/leagues/me);
// always, the teams this phone holds a code for. PL8 (tests/pl8-contract.md, line 8). From
// here, "Find leagues near me" opens /leagues/near.
import { router, useLocalSearchParams, type Href } from "expo-router";
import { Pressable, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls } from "@/components/leagues/calls";
import { leftWords } from "@/components/leagues/captain";
import type { MyLeaguesReply } from "@/components/leagues/types";
import type { TeamCode } from "@/components/leagues/codes";
import { Notice } from "@/components/leagues/parts";
import { useLoad } from "@/components/leagues/use-load";
import { RUN_HOME } from "@/components/leagues/operator";
import { useRunnable } from "@/components/leagues/use-operator";
import { myLeaguesView, type MyLeagueItem } from "@/components/leagues/view";
import { useSession } from "@/lib/use-session";

type Mine = { reply: MyLeaguesReply | null; saved: TeamCode[]; why: string | null };

function Item({ item }: { item: MyLeagueItem }) {
  const where = [item.leagueName, item.seasonName].filter(Boolean).join(" · ");
  const role = item.captainHere ? "Captain on this phone" : item.role === "captain" ? "Captain" : "Player";
  return (
    <Pressable
      role="link"
      aria-label={`${item.teamName}${where ? `, ${where}` : ""}, ${role}`}
      onPress={() => router.push(item.path as Href)}
      className="min-h-11 flex-row items-center justify-between gap-3 rounded-control py-2 active:bg-accent"
    >
      <View className="flex-1 gap-0.5">
        <Text className="text-body font-semibold">{item.teamName}</Text>
        {where ? <Text variant="caption">{where}</Text> : null}
      </View>
      <Text variant="caption">{role}</Text>
    </Pressable>
  );
}

function Section({ title, items }: { title: string; items: MyLeagueItem[] }) {
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="gap-1">
        {items.map((i) => (
          <Item key={`${i.path}:${i.rosterId ?? ""}`} item={i} />
        ))}
      </CardContent>
    </Card>
  );
}

export default function MyLeagues() {
  const session = useSession();
  const signedIn = session.status === "in";
  // Set by the step that brought the person here (a team withdrawn before the start).
  const left = leftWords(useLocalSearchParams<{ said?: string }>().said);
  const { load, again } = useLoad<Mine>(async () => {
    const deps = appLeagueDeps();
    const saved = await deps.codes.list();
    if (!signedIn) return { ok: true, data: { reply: null, saved, why: null } };
    const mine = await leagueCalls(deps.api).mine();
    // The teams on this phone still show when the account's list can't be read.
    return { ok: true, data: { reply: mine.ok ? mine.data : null, saved, why: mine.ok ? null : mine.message } };
  }, [signedIn]);

  return (
    <Screen>
      <Text variant="h1">My leagues</Text>
      {left ? (
        <Card role="status">
          <CardHeader>
            <CardTitle>Team withdrawn</CardTitle>
            <CardDescription aria-live="polite">{left}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}
      {load.state === "loading" ? <Notice title="Loading your teams" /> : null}
      {load.state === "failed" ? <Notice title="Couldn't load your teams" text={load.message} onRetry={again} /> : null}
      {load.state === "ready" ? <Lists mine={load.data} signedIn={signedIn} onRetry={again} /> : null}
      {signedIn ? <RunCard /> : null}
      <Button onPress={() => router.push("/leagues/near" as Href)}>
        <Text>Find leagues near me</Text>
      </Button>
      <Button variant="outline" onPress={() => router.push("/leagues/team/join" as Href)}>
        <Text>Join a team with a code</Text>
      </Button>
      <Button variant="ghost" onPress={() => router.push("/leagues/team/new" as Href)}>
        <Text>Register a new team</Text>
      </Button>
    </Screen>
  );
}

function Lists({ mine, signedIn, onRetry }: { mine: Mine; signedIn: boolean; onRetry(): void }) {
  const view = myLeaguesView(mine.reply, mine.saved);
  const none = view.current.length + view.past.length + view.onThisPhone.length === 0;
  return (
    <View className="gap-4">
      {mine.why ? <Notice title="Couldn't load your account's teams" text={mine.why} onRetry={onRetry} /> : null}
      {none ? (
        <Notice
          title="No teams yet"
          text={signedIn ? "Teams you join show here. Ask your captain for the team's invite link." : "Sign in to see the teams on your account. Teams you join on this phone show here too."}
        />
      ) : null}
      <Section title="This season" items={view.current} />
      <Section title={signedIn ? "On this phone, not on your account yet" : "On this phone"} items={view.onThisPhone} />
      <Section title="Past" items={view.past} />
    </View>
  );
}

/** Signed in: the way to the leagues this phone runs for this account (docs/decisions/0043). */
function RunCard() {
  const { leagues } = useRunnable();
  const n = leagues?.length ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Leagues you run</CardTitle>
        <CardDescription>{n === 0 ? "Run a league from this phone: seasons, schedule, results and playoffs." : n === 1 ? "1 league on this phone." : `${n} leagues on this phone.`}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onPress={() => router.push(RUN_HOME as Href)}>
          <Text>{n === 0 ? "Run a league" : "Open leagues you run"}</Text>
        </Button>
      </CardContent>
    </Card>
  );
}
