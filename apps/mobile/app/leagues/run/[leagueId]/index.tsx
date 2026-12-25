// /leagues/run/<league>: running a league from the phone (docs/decisions/0043): its seasons (a
// new one, or open one to run it), its hall, and the league itself (rename, archive, delete).
// Every change goes with this phone's device key for the league, only for the account that got
// it (use-operator.ts); without one, the gate shows instead and nothing is read with a key.
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls } from "@/components/leagues/calls";
import { clearHall, emptySeasonForm, pickHall, readHall, RUN_HOME, runSeasonPath, runStep, type HallState, type Step } from "@/components/leagues/operator";
import { operatorKeys } from "@/components/leagues/operator-app";
import { gateScreen } from "@/components/leagues/operator-gate";
import { HallCard, LeagueCard, SeasonEditor } from "@/components/leagues/operator-tools";
import { Notice, Said } from "@/components/leagues/parts";
import type { PublicLeague } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { useOperatorKey } from "@/components/leagues/use-operator";
import { localToday, STATUS_WORDS } from "@/components/leagues/view";

export default function RunLeague() {
  const { leagueId = "" } = useLocalSearchParams<{ leagueId: string }>();
  const { access, forget } = useOperatorKey(leagueId);
  const key = access.state === "ready" ? access.key : null;
  const [stopped, setStopped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [hall, setHall] = useState<HallState | null>(null);
  // The league is a public read: no key goes with it, and it is only read once a key is held.
  const { load, again } = useLoad<PublicLeague | null>(async () => {
    if (!key) return { ok: true, data: null };
    const r = await leagueCalls(appLeagueDeps().api).league(leagueId);
    return r.ok ? { ok: true, data: r.data.league } : r;
  }, [leagueId, key]);

  useEffect(() => {
    if (!key) return;
    let stop = false;
    void readHall(appLeagueDeps().api, leagueId, key).then((h) => {
      if (stop) return;
      setHall(h);
      // The hall read is the one read here that carries the key: a wrong-key answer means it stopped (D-P05).
      if (h.stopped) setStopped(true);
    });
    return () => {
      stop = true;
    };
  }, [leagueId, key]);

  const send = useCallback(
    async (step: Step) => {
      if (!key) return { ok: false as const, message: "This phone doesn't run this league.", field: null, code: "no-key" };
      const out = await runStep(appLeagueDeps().api, leagueId, key, step);
      if (!out.ok && out.code === "wrong-key") setStopped(true);
      if (out.ok && step.kind === "rename") await operatorKeys().rename(leagueId, step.name).catch(() => null);
      // A deleted league goes back to the list instead of reading again.
      if (out.ok && step.kind !== "delete-league") again();
      return out;
    },
    [key, leagueId, again],
  );

  const gate = gateScreen(access, stopped, forget);
  if (gate) return gate;
  if (load.state === "loading" || (load.state === "ready" && load.data === null)) return <Screen><Notice title="Loading the league" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">Run your league</Text>
        <Notice title={load.code === "not-found" ? "This league isn't on Runout any more" : "Couldn't load the league"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
      </Screen>
    );
  }
  const league = load.data as PublicLeague;
  const seasons = [...league.seasons].reverse();
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption" className="font-semibold uppercase text-primary">Run your league</Text>
        <Text variant="h1">{league.name}</Text>
        {league.archived ? <Text variant="muted">Archived. Bring it back below to change anything.</Text> : null}
      </View>

      <View className="gap-3">
        <View className="flex-row items-center justify-between gap-2">
          <Text variant="h2">Seasons</Text>
          {!adding && !league.archived ? (
            <Button size="sm" onPress={() => setAdding(true)}>
              <Text>New season</Text>
            </Button>
          ) : null}
        </View>
        <Said text={note} />
        {adding ? (
          <SeasonEditor
            title="New season"
            start={emptySeasonForm(localToday())}
            onCancel={() => setAdding(false)}
            onSave={async (body) => {
              const out = await send({ kind: "new-season", body });
              if (out.ok) {
                setAdding(false);
                setNote(out.said);
                const id = (out.data as { season?: { id?: string } } | null)?.season?.id;
                if (id) router.push(runSeasonPath(leagueId, id) as Href);
              }
              return out;
            }}
          />
        ) : null}
        {seasons.length === 0 && !adding ? <Notice title="No seasons yet" text="Make one to start taking teams." /> : null}
        {seasons.length > 0 ? (
          <Card>
            <CardContent className="gap-1">
              {seasons.map((s) => (
                <Pressable
                  key={s.id}
                  role="link"
                  aria-label={`${s.name}, ${STATUS_WORDS[s.status]}, ${s.teams.length} teams`}
                  onPress={() => router.push(runSeasonPath(leagueId, s.id) as Href)}
                  className="min-h-11 flex-row items-center justify-between gap-3 rounded-control py-2 active:bg-accent"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-body font-semibold">{s.name}</Text>
                    <Text variant="caption">{`${s.gameType} · ${s.teams.length === 1 ? "1 team" : `${s.teams.length} teams`} · ${s.divisions.length === 1 ? "1 division" : `${s.divisions.length} divisions`}`}</Text>
                  </View>
                  <Badge variant={s.status === "running" || s.status === "playoffs" ? "ok" : "outline"}>
                    <Text>{STATUS_WORDS[s.status]}</Text>
                  </Badge>
                </Pressable>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </View>

      <HallCard
        state={hall}
        archived={league.archived}
        onPick={async (venueId) => {
          const out = key ? await pickHall(appLeagueDeps().api, leagueId, key, venueId) : { ok: false as const, message: "", field: null, code: "no-key" };
          if (out.ok) setHall((h) => (h ? { ...h, current: out.data.hall } : h));
          if (!out.ok && out.code === "wrong-key") setStopped(true);
          return out;
        }}
        onClear={async () => {
          const out = key ? await clearHall(appLeagueDeps().api, leagueId, key) : { ok: false as const, message: "", field: null, code: "no-key" };
          if (out.ok) setHall((h) => (h ? { ...h, current: out.data.hall } : h));
          if (!out.ok && out.code === "wrong-key") setStopped(true);
          return out;
        }}
      />

      <LeagueCard
        league={league}
        send={send}
        onDeleted={() => {
          void forget().then(() => router.replace(RUN_HOME as Href));
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle>On this phone</CardTitle>
          <CardDescription>This phone runs the league with its own key, for your account only. Removing the phone on Account, Your devices, stops it at once.</CardDescription>
        </CardHeader>
      </Card>
    </Screen>
  );
}
