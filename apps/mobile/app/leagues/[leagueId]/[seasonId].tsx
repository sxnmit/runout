// /leagues/<league>/<season>: a season's schedule and standings, both public reads.
// PL8 (tests/pl8-contract.md, lines 5, 7).
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls } from "@/components/leagues/calls";
import { Choice, Notice } from "@/components/leagues/parts";
import { ScheduleList } from "@/components/leagues/schedule-list";
import { StandingsTable } from "@/components/leagues/standings-table";
import type { PublicLeague, ScheduleView, StandingsView } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { localToday, STATUS_WORDS } from "@/components/leagues/view";

type Tab = "schedule" | "standings";
const TABS = [
  { key: "schedule", label: "Schedule" },
  { key: "standings", label: "Standings" },
] as const;

type SeasonPage = { league: PublicLeague | null; schedule: ScheduleView; standings: StandingsView };

export default function SeasonScreen() {
  const { leagueId = "", seasonId = "" } = useLocalSearchParams<{ leagueId: string; seasonId: string }>();
  const [tab, setTab] = useState<Tab>("schedule");
  const [picked, setPicked] = useState<string | null>(null);
  const { load, again } = useLoad<SeasonPage>(async () => {
    const calls = leagueCalls(appLeagueDeps().api);
    const [league, schedule, standings] = await Promise.all([calls.league(leagueId), calls.schedule(leagueId, seasonId), calls.standings(leagueId, seasonId)]);
    if (!schedule.ok) return schedule;
    if (!standings.ok) return standings;
    // The league's name is a nicety: the page still shows without it.
    return { ok: true, data: { league: league.ok ? league.data.league : null, schedule: schedule.data, standings: standings.data } };
  }, [leagueId, seasonId]);

  if (load.state === "loading") return <Screen><Notice title="Loading the season" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">League</Text>
        <Notice title={load.code === "not-found" ? "This season isn't on Runout" : "Couldn't load the season"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
      </Screen>
    );
  }
  const { league, schedule, standings } = load.data;
  const season = schedule.season;
  const divisions = standings.divisions;
  const divisionId = picked && divisions.some((d) => d.id === picked) ? picked : (divisions[0]?.id ?? "");
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">{league?.name ?? "League"}</Text>
        <Text variant="muted">{`${season.name} · ${season.gameType} · ${STATUS_WORDS[season.status]}`}</Text>
      </View>
      <Choice<Tab> label="Season view" options={TABS} value={tab} onChange={setTab} />
      {tab === "schedule" ? (
        <ScheduleList fixtures={schedule.fixtures} today={localToday()} />
      ) : (
        <View className="gap-3">
          {divisions.length > 1 ? (
            <Choice label="Division" options={divisions.map((d) => ({ key: d.id, label: d.name }))} value={divisionId} onChange={setPicked} />
          ) : null}
          <StandingsTable view={standings} divisionId={divisionId} />
        </View>
      )}
    </Screen>
  );
}
