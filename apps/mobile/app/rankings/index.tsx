// /rankings: the leaderboard (journey R1). Overall, by game, or one hall's with ?venueId=,
// with provisional players on request. The filters live in the address, so a hall's page
// can link straight to its own board.
// v1 look (Dec 24): overline and title, the game filter as a segmented control, then one dense
// standings table (rank, player, games, rating) in tabular figures, top three ranks marked.
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { Overline } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { Text } from "@/components/ui/text";
import { loadLeaderboard } from "@/components/rankings/calls";
import { boardView, filterFromParams, filterKey, filterParams, GAME_FILTERS, PROVISIONAL_NOTE, type BoardFilter } from "@/components/rankings/model";
import { Chip, FargoNote, LeaderHead, LeaderRowItem, LoadingCard, StateCard } from "@/components/rankings/parts";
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
      <View className="flex-row items-end gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Overline>Runout rankings</Overline>
          <Text variant="h1">{view.kind === "rows" || view.kind === "empty" ? view.scope : "Leaderboard"}</Text>
        </View>
        {session.status === "in" && (
          <Button variant="outline" size="sm" onPress={() => router.push("/rankings/me")}>
            <Text>My rankings</Text>
          </Button>
        )}
      </View>

      <View className="gap-3">
        <Segmented
          kind="radio"
          scroll
          label="Game"
          segments={GAME_FILTERS.map((g) => ({ value: g.value, label: g.label }))}
          value={filter.gameType}
          onChange={(gameType) => change({ gameType })}
        />
        <View className="flex-row flex-wrap items-center gap-2">
          <Chip kind="checkbox" label="Include provisional" selected={filter.provisional} onPress={() => change({ provisional: !filter.provisional })} />
          {filter.venueId && (
            <Button variant="ghost" size="sm" onPress={() => change({ venueId: null })}>
              <Text>All halls</Text>
            </Button>
          )}
        </View>
      </View>

      {view.kind === "loading" ? (
        <LoadingCard label="Loading the leaderboard" />
      ) : view.kind === "error" ? (
        <StateCard title={view.title} message={view.message} onRetry={view.retry ? retry : undefined} busy={busy} />
      ) : view.kind === "empty" ? (
        <StateCard title={view.title} message={view.message} />
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <LeaderHead />
          <View role="list" aria-label="Leaderboard">
            {view.rows.map((r, i) => (
              <View key={r.playerId} role="listitem">
                <LeaderRowItem row={r} last={i === view.rows.length - 1} />
              </View>
            ))}
          </View>
        </Card>
      )}

      {filter.provisional && <Text variant="caption">{PROVISIONAL_NOTE}</Text>}
      <FargoNote />
    </Screen>
  );
}
