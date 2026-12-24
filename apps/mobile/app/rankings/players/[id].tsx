// /rankings/players/<id>: one player's rankings page (journeys R2 to R4). Rating, record,
// form, a chart of the rating and every rated match. The player themself, signed in, can
// leave or rejoin public leaderboards and appeal a match within 14 days.
// v1 look (Dec 24): a hero with initials on felt, the rank in display numerals (from the same
// public, cached overall leaderboard the Rankings screen reads) and the rating with its last move, then segmented tabs: Results (form and rated matches) and Stats (the record as a
// scoreboard, by game, and the rating chart).
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Num } from "@/components/pool/bits";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { Text } from "@/components/ui/text";
import { loadLeaderboard, loadProfile, setPublic } from "@/components/rankings/calls";
import { gameLabel, pct, profileView, streakText } from "@/components/rankings/model";
import { BackButton, FargoNote, FormRow, LoadingCard, MatchRow, PrivacyCard, ProfileHero, RatingChart, StatTile, StateCard } from "@/components/rankings/parts";
import { useCall } from "@/components/rankings/use-call";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const TABS = [
  { value: "results" as const, label: "Results" },
  { value: "stats" as const, label: "Stats" },
];

/** The clock, once a minute: an appeal button goes when its 14 days run out. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const playerId = typeof id === "string" ? id : "";
  // After a privacy change the page reads itself again (retry), keeping the old copy up meanwhile.
  const { call, retry, busy } = useCall(playerId, (signal) => loadProfile(api, playerId, signal));
  const view = profileView(call);
  // The player's place on the overall board, when they are on it (not provisional, top 100).
  const board = useCall(`rank:${playerId}`, (signal) => loadLeaderboard(api, { gameType: null, venueId: null, provisional: false }, signal));
  const rank = board.call?.ok ? (board.call.data.rows.find((r) => r.playerId === playerId)?.rank ?? null) : null;
  const now = useNow();
  const [privacy, setPrivacy] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [tab, setTab] = useState<"results" | "stats">("results");

  if (view.kind !== "ok") {
    return (
      <Screen>
        <BackButton />
        <Text variant="h1">{view.kind === "loading" ? "Player" : view.title}</Text>
        {view.kind === "loading" ? (
          <LoadingCard label="Loading this player" rows={4} />
        ) : view.kind === "missing" ? (
          <StateCard title={view.title} message={view.message} />
        ) : (
          <StateCard title={view.title} message={view.message} onRetry={view.retry ? retry : undefined} busy={busy} />
        )}
        <FargoNote />
      </Screen>
    );
  }

  const p = view.profile;
  const byGame = Object.entries(p.stats.byGameType);
  return (
    <Screen>
      <BackButton />
      <ProfileHero name={p.player.name} rating={p.rating} games={p.games} provisional={p.provisional} history={p.history} rank={rank} />

      {p.mine && (
        <PrivacyCard
          isPublic={p.public}
          busy={privacy.busy || busy}
          error={privacy.error}
          onToggle={async () => {
            setPrivacy({ busy: true, error: null });
            const r = await setPublic(api, !p.public);
            setPrivacy({ busy: false, error: r.ok ? null : r.message });
            if (r.ok) retry();
          }}
        />
      )}

      <Segmented label="Player page" segments={TABS} value={tab} onChange={setTab} />

      {tab === "results" ? (
        <>
          {p.stats.recent.length > 0 && (
            <View className="gap-2">
              <Text variant="h2">Last {p.stats.recent.length}, newest first</Text>
              <FormRow recent={p.stats.recent} />
            </View>
          )}

          <View className="gap-2">
            <Text variant="h2">Rated matches</Text>
            {p.history.length === 0 ? (
              <StateCard title="No rated matches yet" message="Matches show up here once a hall sends in an event's results." />
            ) : (
              <Card className="gap-0 overflow-hidden py-0" role="list" aria-label="Rated matches, newest first">
                {p.history.map((h, i) => (
                  <MatchRow key={h.matchId} h={h} mine={p.mine} now={now} last={i === p.history.length - 1} />
                ))}
              </Card>
            )}
          </View>
        </>
      ) : (
        <>
          <Card className="gap-0 overflow-hidden py-0" aria-label="Record">
            <View className="flex-row border-b border-border">
              <StatTile label="Played" value={p.stats.played} />
              <Separator orientation="vertical" />
              <StatTile label="Won - lost" value={`${p.stats.won} - ${p.stats.lost}`} />
            </View>
            <View className="flex-row border-b border-border">
              <StatTile label="Win rate" value={pct(p.stats.winRate)} />
              <Separator orientation="vertical" />
              <StatTile label="Best rating" value={p.stats.bestRating} />
            </View>
            <View className="flex-row">
              <StatTile label="Streak" value={streakText(p.stats.streak)} />
            </View>
          </Card>

          {byGame.length > 1 && (
            <View className="gap-2">
              <Text variant="h2">By game</Text>
              <Card className="gap-0 overflow-hidden py-0">
                {byGame.map(([g, s], i) => (
                  <View
                    key={g}
                    accessible
                    aria-label={`${gameLabel(g)}: ${s.won} won, ${s.lost} lost`}
                    className={cn("min-h-12 flex-row items-center gap-3 px-4 py-2", i < byGame.length - 1 && "border-b border-border")}
                  >
                    <Text className="flex-1 font-semibold">{gameLabel(g)}</Text>
                    <Num className="text-body text-foreground">
                      {s.won} - {s.lost}
                    </Num>
                  </View>
                ))}
              </Card>
            </View>
          )}

          {p.history.length > 1 ? (
            <RatingChart history={p.history} />
          ) : (
            <StateCard title="No rating chart yet" message="The chart shows once there are two rated matches." />
          )}
        </>
      )}
      <FargoNote />
    </Screen>
  );
}
