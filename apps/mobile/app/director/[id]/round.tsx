// DMS4 Round tab: Start (with a question first), the tables grid with the match on each table,
// pick a winner then confirm, the waiting list, this round's results, the draw record and the
// standings. Every rule is the engine's (components/director/round/round-view.ts names the
// calls); the copy changes only through the open event's apply, and Undo is the shell's.
// DMS8: before the question, Start reads the sign-up list once (at most START_CHECK_MS, "Checking
// sign-ups") and asks the web's "N signed up but not checked in" question when it applies, with
// "Back to check-in". Without a list it asks the phone's own question.
// Contracts: apps/mobile/tests/dms4-contract.md, dms8-contract.md.
import type { Tournament } from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { apiBaseFromEnv } from "@/lib/api";
import { CHECKING, checkInPath, listForStart, readRegistrations, startPrompt } from "@/lib/director/check-in";
import { createSignupServer } from "@/lib/director/signup-server";
import { useFocusNext } from "@/lib/use-focus-next";
import { cn } from "@/lib/utils";

type Pick = { matchId: string; winnerId: string };

const livesWord = (n: number) => `${n} ${n === 1 ? "life" : "lives"}`;

export default function RoundTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { width } = useWindowDimensions();
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  // The Players tab's Start opens this tab with the question already showing (QA F14).
  const [asking, setAsking] = useState(() => asksOnOpen(ask));
  // The sign-up list read for the question now asked (null while it is read).
  const [read, setRead] = useState<{ list: Registration[] | null } | null>(null);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The question swaps out the Start button: the safe choice (Back) takes the focus when it shows,
  // so a second Enter can't start without them, and Start gets it back when Back closes it (the
  // web's focusNext in apps/events/components/director.tsx). Opened from the Players tab's Start,
  // the question is there from the first render.
  const { focusNext, target } = useFocusNext<"back" | "start">(asksOnOpen(ask) ? "back" : null);

  const saved = event.saved;
  const t = saved?.t;
  const eventId = saved?.t.id ?? null;
  const key = saved?.key ?? null;
  // Only an event that has reached the server has a sign-up list to read.
  const onServer = (saved?.rev ?? 0) > 0;
  const checking = asking && onServer && read === null;

  /** One read of the sign-up list for Start, as the web's tryStart: at most START_CHECK_MS, else none. */
  const readList = useCallback(
    async () => (eventId && key ? listForStart(() => readRegistrations(createSignupServer({ origin: apiBaseFromEnv() }), eventId, key)) : null),
    [eventId, key],
  );
  const reading = useRef(false);
  useEffect(() => {
    if (!checking || reading.current) return;
    reading.current = true;
    void readList().then((list) => {
      reading.current = false;
      setRead({ list });
    });
  }, [checking, readList]);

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

  const close = () => {
    setAsking(false);
    setRead(null);
  };
  const begin = async () => {
    if (await run(startStep)) close();
  };
  // Never on the server: no list to wait for, the phone's own question straight away.
  const prompt = !asking ? null : !onServer ? { text: startQuestion(t), start: "Start", back: "Back", backTo: null } : read ? startPrompt(t, read.list) : null;
  const back = () => {
    close();
    if (prompt?.backTo === "check-in") router.replace(checkInPath(t.id));
    else focusNext("start");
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
            {prompt ? (
              <View className="gap-3" aria-live="polite">
                <Text>{prompt.text}</Text>
                <View className="flex-row flex-wrap gap-2">
                  <Button onPress={begin} disabled={busy}>
                    <Text>{prompt.start}</Text>
                  </Button>
                  <Button ref={target("back")} variant="outline" onPress={back} disabled={busy}>
                    <Text>{prompt.back}</Text>
                  </Button>
                </View>
              </View>
            ) : (
              <Button
                ref={target("start")}
                className="self-start"
                disabled={t.players.length < 2 || checking}
                onPress={() => {
                  setProblem(null);
                  setRead(null);
                  setAsking(true);
                  focusNext("back");
                }}
              >
                <Text>{checking ? CHECKING : startLabel(t)}</Text>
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
