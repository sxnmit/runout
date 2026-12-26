// The "Leagues here" and "Rankings" cards on a hall's page (app/venues/[id].tsx). Stateless:
// the screen reads the leagues and hands the view in, so tests press these cards in Node.
// Words and steps are components/finder/hall-leagues.ts.
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { HALL_LEAGUES_WORDS, hallBoardPath, seasonStart, seasonStep, seasonTeams, seasonWhen, type HallLeaguesView } from "./hall-leagues.ts";

export function HallLeaguesCard({ view, onRetry, open }: { view: HallLeaguesView; onRetry: () => void; open: (path: string) => void }) {
  if (view.kind === "none" || view.kind === "loading") return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{HALL_LEAGUES_WORDS.title}</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        {view.kind === "problem" ? (
          <>
            <Text variant="muted" role="status">
              {view.message}
            </Text>
            <Button variant="outline" className="self-start" onPress={onRetry}>
              <Text>Try again</Text>
            </Button>
          </>
        ) : (
          <>
            <Text variant="muted">{view.line}</Text>
            {view.leagues.map((l) => (
              <View key={l.id} className="gap-3">
                <Text variant="h3">{l.name}</Text>
                {l.seasons.map((s) => {
                  const step = seasonStep(l.id, s);
                  const when = seasonWhen(s);
                  return (
                    <View key={s.id} className="gap-1.5 rounded-control border border-border p-3">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className="flex-1 font-semibold">{s.name}</Text>
                        <Badge variant={s.status === "open" ? "ok" : "outline"}>
                          <Text>{s.status === "open" ? "Taking teams" : "In play"}</Text>
                        </Badge>
                      </View>
                      <Text variant="small">
                        {seasonStart(s)}
                        {when ? ` · ${when}` : ""}
                      </Text>
                      <View className="flex-row flex-wrap items-center justify-between gap-2">
                        <Text variant="caption">{seasonTeams(s)}</Text>
                        <Button size="sm" variant={step.primary ? "default" : "outline"} onPress={() => open(step.path)} accessibilityLabel={`${step.label}: ${l.name}, ${s.name}`}>
                          <Text>{step.label}</Text>
                        </Button>
                      </View>
                    </View>
                  );
                })}
              </View>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** The hall's own leaderboard, when its staff linked the venue account its rankings are kept under. */
export function HallRankingsCard({ venueAccountId, name, open }: { venueAccountId: string | null; name: string; open: (path: string) => void }) {
  if (!venueAccountId) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{HALL_LEAGUES_WORDS.rankingsTitle}</CardTitle>
      </CardHeader>
      <CardContent className="gap-1">
        <Pressable
          role="link"
          accessibilityLabel={`${name} leaderboard`}
          onPress={() => open(hallBoardPath(venueAccountId))}
          className="min-h-11 flex-row items-center gap-2 rounded-control active:bg-accent"
        >
          <View className="flex-1 gap-0.5">
            <Text variant="h3">{HALL_LEAGUES_WORDS.board}</Text>
            <Text variant="muted">{HALL_LEAGUES_WORDS.rankingsNote}</Text>
          </View>
          <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
        </Pressable>
      </CardContent>
    </Card>
  );
}
