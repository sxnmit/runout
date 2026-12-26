// A season's schedule: every league night with its matches, or one team's own matches with the
// next one marked. PL8 (tests/pl8-contract.md, line 5).

import { View } from "react-native";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { Fixture } from "./types.ts";
import { dayLabel, matchLine, nextMatch, teamMatches } from "./view.ts";

type Night = { key: string; title: string; fixtures: Fixture[] };

/** Fixtures grouped into league nights (by stage and week), in play order; byes last in each night. */
function nights(fixtures: readonly Fixture[]): Night[] {
  const map = new Map<string, { stage: Fixture["stage"]; week: number; playDate: string; fixtures: Fixture[] }>();
  for (const f of fixtures) {
    const k = `${f.stage}:${f.week}`;
    const n = map.get(k) ?? { stage: f.stage, week: f.week, playDate: f.playDate, fixtures: [] };
    if (f.playDate < n.playDate && f.status !== "postponed") n.playDate = f.playDate;
    n.fixtures.push(f);
    map.set(k, n);
  }
  return [...map.entries()]
    .sort(([, a], [, b]) => (a.stage === b.stage ? a.week - b.week : a.stage === "regular" ? -1 : 1))
    .map(([key, n]) => ({
      key,
      title: `${n.stage === "playoff" ? `Playoff round ${n.week}` : `Week ${n.week}`} · ${dayLabel(n.playDate)}`,
      fixtures: [...n.fixtures].sort((a, b) => Number(a.away === null) - Number(b.away === null) || a.home.name.localeCompare(b.home.name)),
    }));
}

function MatchRow({ f, teamId, next }: { f: Fixture; teamId?: string; next?: boolean }) {
  const line = matchLine(f, teamId ?? f.home.id);
  const title = teamId ? (f.away === null ? "Bye" : `vs ${line.opponent}`) : f.away === null ? `${f.home.name}: bye` : `${f.home.name} vs ${f.away.name}`;
  const score = teamId ? line.score : f.result ? `${f.result.homeGames} to ${f.result.awayGames}` : "";
  const label = [next ? "Next match" : "", title, teamId ? line.date : "", score, line.status].filter(Boolean).join(", ");
  return (
    <View accessible aria-label={label} className={cn("flex-row items-center justify-between gap-3 py-2", next && "rounded-control bg-accent px-2")}>
      <View className="flex-1 gap-0.5">
        {next ? <Text className="text-caption font-semibold text-primary">Next match</Text> : null}
        <Text className="text-body font-semibold">{title}</Text>
        {teamId ? <Text variant="caption">{line.date}</Text> : null}
      </View>
      <View className="items-end gap-0.5">
        {score ? <Text className="text-body font-semibold">{score}</Text> : null}
        {line.status ? <Text variant="caption">{line.status}</Text> : null}
      </View>
    </View>
  );
}

export function ScheduleList({ fixtures, teamId, today }: { fixtures: Fixture[]; teamId?: string; today: string }) {
  if (fixtures.length === 0) return <Text variant="muted">No matches yet. The schedule shows here once the season starts.</Text>;
  if (teamId) {
    const mine = teamMatches(fixtures, teamId);
    const next = nextMatch(fixtures, teamId, today);
    if (mine.length === 0) return <Text variant="muted">This team has no matches yet.</Text>;
    return (
      <Card>
        <CardContent className="gap-1">
          {mine.map((f) => (
            <MatchRow key={f.id} f={f} teamId={teamId} next={f.id === next?.id} />
          ))}
        </CardContent>
      </Card>
    );
  }
  return (
    <View className="gap-4">
      {nights(fixtures).map((n) => (
        <Card key={n.key}>
          <CardHeader>
            <CardTitle>{n.title}</CardTitle>
          </CardHeader>
          <CardContent className="gap-1">
            {n.fixtures.map((f) => (
              <MatchRow key={f.id} f={f} />
            ))}
          </CardContent>
        </Card>
      ))}
    </View>
  );
}
