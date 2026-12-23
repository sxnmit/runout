// One division's standings: rank, team, played, won-tied-lost and points, withdrawn teams
// marked, and how many results still wait to count. PL8 (tests/pl8-contract.md, line 7).

import { View } from "react-native";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { StandingsView } from "./types.ts";
import { standingsTable } from "./view.ts";

function Cell({ children, wide, strong }: { children: React.ReactNode; wide?: boolean; strong?: boolean }) {
  return <Text className={wide ? "flex-1 text-small" : `w-10 text-right text-small${strong ? " font-semibold" : ""}`}>{children}</Text>;
}

export function StandingsTable({ view, divisionId }: { view: StandingsView; divisionId: string }) {
  const table = standingsTable(view, divisionId);
  if (table.rows.length === 0) return <Text variant="muted">No teams in this division yet.</Text>;
  return (
    <View className="gap-2">
      <Card>
        <CardContent className="gap-0">
          <View className="flex-row items-center gap-2 border-b border-border pb-2" importantForAccessibility="no-hide-descendants" aria-hidden>
            <Text variant="caption" className="w-6">
              #
            </Text>
            <Text variant="caption" className="flex-1">
              Team
            </Text>
            <Text variant="caption" className="w-10 text-right">
              P
            </Text>
            <Text variant="caption" className="w-16 text-right">
              W-T-L
            </Text>
            <Text variant="caption" className="w-10 text-right">
              Pts
            </Text>
          </View>
          {table.rows.map((r) => (
            <View
              key={r.teamId}
              accessible
              aria-label={`${r.rank}. ${r.name}${r.mark ? `, ${r.mark}` : ""}. Played ${r.played}, won ${r.won}, tied ${r.tied}, lost ${r.lost}. ${r.points} points.`}
              className="min-h-11 flex-row items-center gap-2 border-b border-border py-2"
            >
              <Text className="w-6 text-small font-semibold">{r.rank}</Text>
              <View className="flex-1">
                <Cell wide>{r.name}</Cell>
                {r.mark ? <Text variant="caption">{r.mark}</Text> : null}
              </View>
              <Cell>{r.played}</Cell>
              <Text className="w-16 text-right text-small">{`${r.won}-${r.tied}-${r.lost}`}</Text>
              <Cell strong>{r.points}</Cell>
            </View>
          ))}
        </CardContent>
      </Card>
      {table.waitingText ? <Text variant="caption">{table.waitingText}. They count once confirmed, or 48 hours after entry.</Text> : null}
    </View>
  );
}
