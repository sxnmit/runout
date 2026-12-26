// /leagues/near: "Leagues near me", as on the web's /leagues. Leagues with a season taking teams
// or in play, nearest first (GET /api/v1/leagues/near), found by city or near the phone's
// location (read only on a tap of Near me, rounded, never saved). Each season goes to its
// register screen while it takes teams, or to its standings once in play. Public reads only.
import { router, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Search } from "@/components/finder/data";
import { SearchPanel } from "@/components/finder/search-panel";
import { Empty, Loading, Problem } from "@/components/finder/states";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { loadNear } from "@/components/leagues/calls";
import { addPage, distanceText, hallAddress, nearStatus, seasonNext, seasonStart, seasonTag, seasonTeams, seasonWhen, type FoundLeague, type LeaguesNearReply } from "@/components/leagues/near";
import { Screen } from "@/components/screen";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

type Load = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; reply: LeaguesNearReply; shown: FoundLeague[]; search: Search } | { kind: "error"; message: string };

const OFF_WORDS = "Finding leagues isn't switched on here yet.";

export default function LeaguesNearScreen() {
  const [load, setLoad] = useState<Load>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [last, setLast] = useState<Search | null>(null);
  // Only the newest search's answer is shown: an older one that comes back late is dropped.
  const asked = useRef(0);

  const run = useCallback(async (s: Search) => {
    const mine = ++asked.current;
    setLast(s);
    setNotice(null);
    setLoad({ kind: "loading" });
    const r = await loadNear(appLeagueDeps().api, s);
    if (mine !== asked.current) return;
    if (!r.ok) return setLoad({ kind: "error", message: r.code === "use-legacy" ? OFF_WORDS : r.message });
    setLoad({ kind: "ready", reply: r.data, shown: r.data.results, search: s });
  }, []);

  useEffect(
    () => () => {
      // Leaving the screen drops any answer still on its way.
      asked.current++;
    },
    [],
  );

  const showMore = async () => {
    if (load.kind !== "ready" || load.reply.nextOffset === null || more) return;
    const mine = asked.current;
    setMore(true);
    const r = await loadNear(appLeagueDeps().api, load.search, load.reply.nextOffset);
    setMore(false);
    if (mine !== asked.current) return;
    if (!r.ok) return setNotice(r.message);
    setLoad({ ...load, reply: r.data, shown: addPage(load.shown, r.data.results) });
  };

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption">Leagues</Text>
        <Text variant="h1">Leagues near me</Text>
        <Text variant="muted">Leagues with a season taking teams or in play. Register a team, or see where a season stands.</Text>
      </View>
      <SearchPanel busy={load.kind === "loading"} onSearch={(s) => void run(s)} onProblem={setNotice} />
      {notice ? (
        <Text role="alert" className="text-destructive">
          {notice}
        </Text>
      ) : null}
      {load.kind === "loading" ? <Loading label="Finding leagues" /> : null}
      {load.kind === "error" ? <Problem message={load.message} onRetry={last ? () => void run(last) : undefined} /> : null}
      {load.kind === "ready" ? (
        <View className="gap-3">
          <Text variant="muted" role="status" aria-live="polite">
            {nearStatus(load.reply, load.shown.length)}
          </Text>
          {load.shown.length === 0 ? (
            <Empty title="No leagues here yet">
              <Text variant="muted">Try a wider distance or another city. Halls near you may still run events.</Text>
              <Button variant="outline" className="self-start" onPress={() => router.push("/venues" as Href)}>
                <Text>Find a place to play</Text>
              </Button>
            </Empty>
          ) : (
            <View className="gap-3" role="list" aria-label="Leagues, nearest first">
              {load.shown.map((l) => (
                <LeagueCard key={l.id} league={l} />
              ))}
            </View>
          )}
          {load.reply.nextOffset !== null ? (
            <Button variant="outline" onPress={() => void showMore()} disabled={more}>
              <Text>{more ? "Loading" : "Show more leagues"}</Text>
            </Button>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

function LeagueCard({ league }: { league: FoundLeague }) {
  const far = distanceText(league);
  const address = hallAddress(league);
  return (
    <Card role="listitem" aria-label={`${league.name} at ${league.hall.name}${far ? `, ${far} away` : ""}`}>
      <CardHeader className="gap-1">
        <View className="flex-row items-start justify-between gap-3">
          <CardTitle className="flex-1">{league.name}</CardTitle>
          {far ? <Text variant="caption">{far}</Text> : null}
        </View>
        <CardDescription>{[league.hall.name, address].filter(Boolean).join(" · ")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {league.seasons.map((s) => {
          const next = seasonNext(league.id, s);
          return (
            <View key={s.id} className="gap-1 rounded-control border border-border px-3 py-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="flex-1 font-semibold">{s.name}</Text>
                <Badge variant={s.status === "open" ? "ok" : "outline"}>
                  <Text>{seasonTag(s)}</Text>
                </Badge>
              </View>
              <Text variant="caption">{[seasonWhen(s), seasonStart(s)].filter(Boolean).join(" · ")}</Text>
              <Text variant="small">{seasonTeams(s)}</Text>
              <Button size="sm" variant={next.primary ? "default" : "outline"} className="self-start" onPress={() => router.push(next.path as Href)}>
                <Text>{next.label}</Text>
              </Button>
            </View>
          );
        })}
      </CardContent>
    </Card>
  );
}
