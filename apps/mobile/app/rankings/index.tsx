// /rankings: the leaderboard (journey R1). Overall, by game, or one hall's with ?venueId=,
// with provisional players on request. The filters live in the address, so a hall's page
// can link straight to its own board.
import { router, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { loadLeaderboard } from "@/components/rankings/calls";
import { boardView, filterFromParams, filterKey, filterParams, GAME_FILTERS, PROVISIONAL_NOTE, type BoardFilter } from "@/components/rankings/model";
import { Chip, FargoNote, LeaderRowItem, StateCard } from "@/components/rankings/parts";
import { useCall } from "@/components/rankings/use-call";
import { api } from "@/lib/api";
import { useSession } from "@/lib/use-session";

export default function LeaderboardScreen() {
  const params = useLocalSearchParams<{ game?: string; venueId?: string; provisional?: string }>();
  const filter = filterFromParams(params);
  const { call, retry, busy } = useCall(filterKey(filter), (signal) => loadLeaderboard(api, filter, signal));
  const view = boardView(filter, call);
  const session = useSession();
  const change = (next: Partial<BoardFilter>) => router.setParams(filterParams({ ...filter, ...next }));

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption">Runout rankings</Text>
        <Text variant="h1">{view.kind === "rows" || view.kind === "empty" ? view.scope : "Leaderboard"}</Text>
      </View>

      {session.status === "in" && (
        <Button variant="outline" className="self-start" onPress={() => router.push("/rankings/me")}>
          <Text>My rankings</Text>
        </Button>
      )}

      <View className="gap-2">
        <Text variant="label" nativeID="game-filter">
          Game
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} role="radiogroup" aria-labelledby="game-filter" contentContainerClassName="gap-2">
          {GAME_FILTERS.map((g) => (
            <Chip key={g.label} label={g.label} selected={filter.gameType === g.value} onPress={() => change({ gameType: g.value })} />
          ))}
        </ScrollView>
        <View className="flex-row flex-wrap gap-2">
          <Chip kind="checkbox" label="Include provisional" selected={filter.provisional} onPress={() => change({ provisional: !filter.provisional })} />
          {filter.venueId && (
            <Button variant="ghost" size="sm" onPress={() => change({ venueId: null })}>
              <Text>All halls</Text>
            </Button>
          )}
        </View>
      </View>

      {view.kind === "loading" ? (
        <StateCard title="Loading the leaderboard" />
      ) : view.kind === "error" ? (
        <StateCard title={view.title} message={view.message} onRetry={view.retry ? retry : undefined} busy={busy} />
      ) : view.kind === "empty" ? (
        <StateCard title={view.title} message={view.message} />
      ) : (
        <Card className="gap-0 py-0" role="list" aria-label="Leaderboard">
          {view.rows.map((r, i) => (
            <View key={r.playerId} role="listitem">
              <LeaderRowItem row={r} last={i === view.rows.length - 1} />
            </View>
          ))}
        </Card>
      )}

      {filter.provisional && <Text variant="caption">{PROVISIONAL_NOTE}</Text>}
      <FargoNote />
    </Screen>
  );
}
