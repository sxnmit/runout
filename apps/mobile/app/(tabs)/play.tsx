// The Play tab: rankings and practice in one place (audit Dec 27, item 2). The top players come
// from the public leaderboard (no sign-in); My rankings opens the player's own page, where they
// choose whether they show on public rankings and appeal a result; Drills opens practice.
// Words, links and the read: components/play/model.ts.
import { router } from "expo-router";
import { Dumbbell, Trophy, type LucideIcon } from "lucide-react-native";
import { View } from "react-native";
import { BUILT_IN_DRILLS } from "@runout/domain/drills";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { drillsCount, PLAY_LINKS, PLAY_WORDS, topPath, topView } from "@/components/play/model";
import { LeaderRowItem, StateCard } from "@/components/rankings/parts";
import { useCall } from "@/components/rankings/use-call";
import { api } from "@/lib/api";
import type { LeaderboardReply } from "@runout/api/rankings";
import { useSession } from "@/lib/use-session";

/** A part's title with its mark: a trophy for rankings, a dumbbell for practice. */
function PartTitle({ icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <View aria-hidden className="h-9 w-9 items-center justify-center rounded-full bg-secondary">
        <Icon as={icon} size={18} className="text-primary" />
      </View>
      <CardTitle className="flex-1">{title}</CardTitle>
    </View>
  );
}

export default function Play() {
  const session = useSession();
  const signedIn = session.status === "in";
  const { call, retry, busy } = useCall("play-top", (signal) => api.get<LeaderboardReply>(topPath(), { auth: "none", signal }));
  const top = topView(call);
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">{PLAY_WORDS.title}</Text>
        <Text variant="muted">{PLAY_WORDS.lead}</Text>
      </View>

      <View className="gap-3">
        <Card className={top.kind === "rows" ? "pb-0" : undefined}>
          <CardHeader>
            <PartTitle icon={Trophy} title={PLAY_WORDS.top} />
            <CardDescription>{PLAY_WORDS.topDetail}</CardDescription>
          </CardHeader>
          {top.kind === "rows" ? (
            <View role="list" aria-label={PLAY_WORDS.top} className="border-t border-border">
              {top.rows.map((r, i) => (
                <View key={r.playerId} role="listitem">
                  <LeaderRowItem row={r} last={i === top.rows.length - 1} />
                </View>
              ))}
            </View>
          ) : null}
        </Card>
        {top.kind === "loading" ? <StateCard title="Loading the leaders" /> : null}
        {top.kind === "error" ? <StateCard title={top.title} message={top.message} onRetry={top.retry ? retry : undefined} busy={busy} /> : null}
        {top.kind === "empty" ? <StateCard title={top.title} message={top.message} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button onPress={() => router.push(PLAY_LINKS.leaderboard as never)}>
            <Text>{PLAY_WORDS.board}</Text>
          </Button>
          {signedIn ? (
            <Button variant="outline" onPress={() => router.push(PLAY_LINKS.mine as never)}>
              <Text>{PLAY_WORDS.mine}</Text>
            </Button>
          ) : null}
        </View>
        {signedIn || session.status === "out" ? <Text variant="caption">{signedIn ? PLAY_WORDS.mineDetail : PLAY_WORDS.signedOut}</Text> : null}
        {session.status === "out" ? (
          <Button variant="outline" className="self-start" onPress={() => router.push(PLAY_LINKS.signIn as never)}>
            <Text>Sign in</Text>
          </Button>
        ) : null}
      </View>

      <Card>
        <CardHeader>
          <PartTitle icon={Dumbbell} title={PLAY_WORDS.drills} />
          <CardDescription>{PLAY_WORDS.drillsDetail}</CardDescription>
        </CardHeader>
        <CardContent>
          <Text variant="small">{drillsCount(BUILT_IN_DRILLS.length)}</Text>
        </CardContent>
        <CardFooter>
          <Button onPress={() => router.push(PLAY_LINKS.drills as never)}>
            <Text>{PLAY_WORDS.openDrills}</Text>
          </Button>
        </CardFooter>
      </Card>
    </Screen>
  );
}
