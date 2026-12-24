// The season screen's Playoffs tab: reads GET .../playoffs (a public read) when the tab opens,
// with the season's schedule again for the latest scores (so Try again picks up a result
// counted since the page loaded), marks this phone's teams, and draws one division's bracket
// at a time. Loading, a failed or offline read (with Try again) and a season with no bracket
// each get their own card.

import { useState } from "react";
import { View } from "react-native";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { Bracket } from "@/components/leagues/bracket";
import { playoffsFailTitle, type BracketLayout } from "@/components/leagues/bracket-layout";
import { readPlayoffs } from "@/components/leagues/calls";
import { Choice, Notice } from "@/components/leagues/parts";
import type { Fixture } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { localToday } from "@/components/leagues/view";

export function PlayoffsTab({ leagueId, seasonId, fixtures }: { leagueId: string; seasonId: string; fixtures: readonly Fixture[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { load, again } = useLoad<BracketLayout>(() => readPlayoffs(appLeagueDeps(), { leagueId, seasonId }, fixtures, localToday()), [leagueId, seasonId, fixtures]);

  if (load.state === "loading") return <Notice title="Loading the playoffs" />;
  if (load.state === "failed") {
    return <Notice title={playoffsFailTitle(load.code)} text={load.message} onRetry={again} />;
  }
  const { divisions, empty, finished } = load.data;
  if (empty) return <Notice title={empty.title} text={empty.text} />;
  const shown = divisions.find((d) => d.id === picked) ?? divisions[0];
  return (
    <View className="gap-3">
      {divisions.length > 1 ? (
        <Choice label="Division" options={divisions.map((d) => ({ key: d.id, label: d.mine ? `${d.name} · yours` : d.name }))} value={shown.id} onChange={setPicked} />
      ) : null}
      <Bracket division={shown} finished={finished} />
    </View>
  );
}
