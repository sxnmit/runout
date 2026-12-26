// /leagues/<league>: a league's page, where a shared league link opens (lib/links.ts). With a
// season in the link (?season=), or only one season, it opens that season's screen; with
// several it lists them, newest first. ?team=new with a season taking teams opens the
// register screen, as the web's link does. Public read only (GET /api/v1/leagues/:id).
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { Screen } from "@/components/screen";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls } from "@/components/leagues/calls";
import { leagueLanding } from "@/components/leagues/league-link";
import { Notice } from "@/components/leagues/parts";
import { useLoad } from "@/components/leagues/use-load";
import { dayLabel, STATUS_WORDS } from "@/components/leagues/view";
import type { PublicLeague } from "@/components/leagues/types";

export default function LeagueScreen() {
  const { leagueId = "", season, team } = useLocalSearchParams<{ leagueId: string; season?: string; team?: string }>();
  const { load, again } = useLoad<{ league: PublicLeague }>(() => leagueCalls(appLeagueDeps().api).league(leagueId), [leagueId]);
  const landing = load.state === "ready" ? leagueLanding(load.data.league, { season: typeof season === "string" ? season : null, team: typeof team === "string" ? team : null }) : null;
  const go = landing?.kind === "go" ? landing.path : null;

  useEffect(() => {
    // Replace, so Back from the season leaves the link rather than landing here again.
    if (go) router.replace(go as Href);
  }, [go]);

  if (load.state === "loading" || go) return <Screen><Notice title="Opening the league" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">League</Text>
        <Notice title={load.code === "not-found" ? "This league isn't on Runout" : "Couldn't load the league"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
      </Screen>
    );
  }
  const league = load.data.league;
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption">League</Text>
        <Text variant="h1">{league.name}</Text>
      </View>
      {landing?.kind === "empty" || !landing ? (
        <Notice title="No season out yet" text="Check back soon. The league's seasons show here once one is set up." />
      ) : landing.kind === "list" ? (
        <Card>
          <CardHeader>
            <CardTitle>Seasons</CardTitle>
          </CardHeader>
          <CardContent className="gap-1">
            {landing.seasons.map((s) => (
              <Pressable
                key={s.id}
                role="link"
                aria-label={`${s.name}, ${STATUS_WORDS[s.status]}`}
                onPress={() => router.push(`/leagues/${encodeURIComponent(league.id)}/${encodeURIComponent(s.id)}` as Href)}
                className="min-h-11 flex-row items-center justify-between gap-3 rounded-control py-2 active:bg-accent"
              >
                <View className="flex-1 gap-0.5">
                  <Text className="text-body font-semibold">{s.name}</Text>
                  <Text variant="caption">
                    {s.gameType} · from {dayLabel(s.startsOn)}
                  </Text>
                </View>
                <Text variant="caption" className={s.id === landing.current ? "text-primary" : undefined}>
                  {STATUS_WORDS[s.status]}
                </Text>
              </Pressable>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </Screen>
  );
}
