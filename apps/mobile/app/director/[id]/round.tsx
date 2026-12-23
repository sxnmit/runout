// DMS4 Round tab: Start (with a question first), the tables grid with the match on each table,
// pick a winner then confirm, the waiting list, this round's results, the draw record and the
// standings. Every rule is the engine's (components/director/round/round-view.ts names the
// calls); the copy changes only through the open event's apply, and Undo is the shell's.
// Contract: apps/mobile/tests/dms4-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { startLabel } from "@/components/director/players/player-form";
import {
  asksOnOpen,
  confirmWinnerLabel,
  GRID_GAP,
  MIN_TAP,
  roundView,
  startQuestion,
  startStep,
  tableGrid,
  winnerStep,
  type MatchRow,
  type Side,
} from "@/components/director/round/round-view";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Pick = { matchId: string; winnerId: string };

const livesWord = (n: number) => `${n} ${n === 1 ? "life" : "lives"}`;

export default function RoundTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { width } = useWindowDimensions();
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  // The Players tab's Start opens this tab with the question already showing (QA F14).
  const [asking, setAsking] = useState(() => asksOnOpen(ask));
  const [picked, setPicked] = useState<Pick | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const t = event.saved?.t;
  if (!t) return null;
  const v = roundView(t);
  const grid = tableGrid(width, v.tables.length);
  // A pick on a match that has since finished (another device, Undo) is dropped.
  const pick = picked && v.canReport && v.tables.some((c) => c.match?.id === picked.matchId) ? picked : null;

  const run = async (step: (x: Tournament) => Tournament) => {
    setBusy(true);
    const result = await event.apply(step);
    setBusy(false);
    setProblem(result.ok ? null : result.message);
    return result.ok;
  };

  const begin = async () => {
    if (await run(startStep)) setAsking(false);
  };
  const confirm = async () => {
    if (!pick) return;
    if (await run(winnerStep(pick.matchId, pick.winnerId))) setPicked(null);
  };

  return (
    <Screen className="pt-4">
      {problem ? (
        <Text className="text-destructive" role="alert" aria-live="assertive">
          {problem}
        </Text>
      ) : null}

      {v.phase === "cancelled" ? (
        <Card>
          <CardHeader>
            <CardTitle>This event is cancelled</CardTitle>
            <Text variant="muted">Nothing on the tables can change until it is reopened.</Text>
          </CardHeader>
        </Card>
      ) : null}

      {v.phase === "setup" ? (
        <Card>
          <CardHeader>
            <CardTitle>Ready to start?</CardTitle>
            <Text variant="muted">
              {t.players.length} {t.players.length === 1 ? "player" : "players"} on {t.tables} {t.tables === 1 ? "table" : "tables"}. Add players on the
              Players tab.
            </Text>
          </CardHeader>
          <CardContent className="gap-3">
            {asking ? (
              <View className="gap-3" aria-live="polite">
                <Text>{startQuestion(t)}</Text>
                <View className="flex-row flex-wrap gap-2">
                  <Button onPress={begin} disabled={busy}>
                    <Text>Start</Text>
                  </Button>
                  <Button variant="outline" onPress={() => setAsking(false)} disabled={busy}>
                    <Text>Back</Text>
                  </Button>
                </View>
              </View>
            ) : (
              <Button
                className="self-start"
                disabled={t.players.length < 2}
                onPress={() => {
                  setProblem(null);
                  setAsking(true);
                }}
              >
                <Text>{startLabel(t)}</Text>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      {v.phase === "done" ? (
        <Card>
          <CardHeader>
            <CardTitle>Finished</CardTitle>
            {v.standings[0] ? <Text variant="muted">{v.standings[0].name} won.</Text> : null}
          </CardHeader>
        </Card>
      ) : null}

      {v.phase === "running" ? (
        <View className="gap-3">
          <Text variant="h2">Round {v.round}</Text>
          <Text variant="muted">Tap the player who won, then confirm.</Text>
          <View className="flex-row flex-wrap" style={{ gap: GRID_GAP }}>
            {v.tables.map((cell) => {
              const mine = pick && cell.match && pick.matchId === cell.match.id ? pick : null;
              return (
                <TableCard
                  key={cell.table}
                  table={cell.table}
                  match={cell.match}
                  width={grid.cellWidth}
                  pick={mine}
                  busy={busy}
                  onPick={(winnerId) => {
                    setProblem(null);
                    if (cell.match) setPicked({ matchId: cell.match.id, winnerId });
                  }}
                  onConfirm={confirm}
                  onCancel={() => setPicked(null)}
                  confirmLabel={mine ? confirmWinnerLabel(t, mine.winnerId) : ""}
                />
              );
            })}
          </View>
          <Text variant="caption">
            Tables are called in draw order, lowest free table first. Moving a match to another table and fixing an older result are not available yet. Undo
            takes back the latest change.
          </Text>
        </View>
      ) : null}

      {v.phase === "running" ? (
        <Section title="Waiting for a table">
          {v.waiting.length === 0 ? (
            <Text variant="muted">{v.waitingNote}</Text>
          ) : (
            v.waiting.map((m, i) => (
              <Text key={m.id}>
                {i + 1}. {m.a.name} vs {m.b.name}
              </Text>
            ))
          )}
          {v.bye ? <Text variant="muted">{v.bye} has the bye this round.</Text> : null}
        </Section>
      ) : null}

      {v.played.length > 0 ? (
        <Section title={`Results, round ${v.round}`}>
          {v.played.map((r) => (
            <Text key={r.id}>
              {r.winner} beat {r.loser}
            </Text>
          ))}
        </Section>
      ) : null}

      {v.draw ? (
        <Section title={`How round ${v.draw.round} was drawn`}>
          <Text variant="muted">Shuffled from the event&apos;s fixed seed, then paired from the top.</Text>
          {v.draw.pairs.map(([a, b], i) => (
            <Text key={`${i}-${a}-${b}`}>
              {i + 1}. {a} vs {b}
            </Text>
          ))}
          {v.draw.bye ? <Text variant="muted">Bye: {v.draw.bye}</Text> : null}
        </Section>
      ) : null}

      {v.phase !== "setup" ? (
        <Section title="Standings">
          {v.standings.map((s) => (
            <View key={s.id} className="min-h-11 flex-row items-center justify-between gap-3 border-b border-border">
              <Text className={cn("flex-1", s.lives === 0 && "text-muted-foreground")} numberOfLines={1}>
                {s.place != null ? `${s.place}. ` : ""}
                {s.name}
              </Text>
              <Text variant="muted">{s.lives === 0 ? "Out" : livesWord(s.lives)}</Text>
            </View>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2">
      <Text variant="h3">{title}</Text>
      {children}
    </View>
  );
}

function TableCard({
  table,
  match,
  width,
  pick,
  busy,
  onPick,
  onConfirm,
  onCancel,
  confirmLabel,
}: {
  table: number;
  match: MatchRow | null;
  width: number;
  pick: Pick | null;
  busy: boolean;
  onPick: (winnerId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel: string;
}) {
  return (
    <View
      className={cn("gap-2 rounded-box border bg-card p-3", pick ? "border-primary" : "border-border")}
      style={{ width }}
      aria-label={match ? `Table ${table}, ${match.a.name} vs ${match.b.name}` : `Table ${table}, free`}
    >
      <Text variant="caption" className="font-semibold">
        Table {table}
      </Text>
      {match ? (
        <>
          <PlayerButton side={match.a} picked={pick?.winnerId === match.a.id} onPress={() => onPick(match.a.id)} disabled={busy} />
          <Text variant="caption" className="text-center" aria-hidden>
            vs
          </Text>
          <PlayerButton side={match.b} picked={pick?.winnerId === match.b.id} onPress={() => onPick(match.b.id)} disabled={busy} />
          {pick ? (
            <View className="gap-2" aria-live="polite">
              <Button onPress={onConfirm} disabled={busy}>
                <Text numberOfLines={2} className="text-center">
                  {confirmLabel}
                </Text>
              </Button>
              <Button variant="ghost" size="sm" onPress={onCancel} disabled={busy}>
                <Text>Cancel</Text>
              </Button>
            </View>
          ) : null}
        </>
      ) : (
        <Text variant="muted" style={{ minHeight: MIN_TAP }}>
          Free
        </Text>
      )}
    </View>
  );
}

function PlayerButton({ side, picked, onPress, disabled }: { side: Side; picked: boolean; onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      role="button"
      aria-selected={picked}
      aria-label={`${side.name}, ${livesWord(side.lives)}${picked ? ", picked to win" : ""}`}
      onPress={onPress}
      disabled={disabled}
      style={{ minHeight: MIN_TAP }}
      className={cn("justify-center rounded-control border px-3 py-2", picked ? "border-primary bg-primary" : "border-border bg-background active:bg-accent")}
    >
      <Text className={cn("font-semibold", picked && "text-primary-foreground")} numberOfLines={2}>
        {side.name}
      </Text>
      <Text variant="caption" className={cn(picked && "text-primary-foreground")}>
        {livesWord(side.lives)}
      </Text>
    </Pressable>
  );
}
