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
  GRID_PADDING,
  MIN_TAP,
  roundView,
  startQuestion,
  startStep,
  tableGrid,
  winnerStep,
  type MatchRow,
  type Side,
} from "@/components/director/round/round-view";
import { Block, EmptyState, ListCard, ListRow, Num, Overline } from "@/components/pool/bits";
import { gutterRanks } from "@/components/pool/ranks";
import { BallLives, QueueRow, ResultRow, StandingLine, TableTile } from "@/components/scoreboard";
import { Badge } from "@/components/ui/badge";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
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
  // Start is the screen's one yellow only once there is a match to play; before that it's raised and quiet.
  const ready = t.players.length >= 2;
  // Matches on tables as the live view's two-line rows, full width in one list card. A wide
  // screen (a venue tablet) splits them into side-by-side cards once each can be ROW_MIN wide;
  // tableGrid keeps that from ever making more columns than there are matches.
  const playing = v.tables.filter((c): c is PlayingCell => c.match != null);
  const free = v.tables.filter((c) => c.match == null).map((c) => c.table);
  const columns = splitColumns(playing, rowColumns(width, playing.length));
  // The rank gutter: places as numbers, and while play is on a rank by lives for everyone still in.
  const ranks = gutterRanks(v.standings, v.phase === "running", String);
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

      {v.phase === "cancelled" ? <EmptyState title="This event is cancelled" message="Nothing on the tables can change until it is reopened." /> : null}

      {v.phase === "setup" ? (
        <View className="gap-4 rounded-box border border-border bg-card p-4">
          <View className="gap-1">
            <Overline>Not started</Overline>
            <Text variant="h2">Ready to start?</Text>
          </View>
          <View className="flex-row gap-3">
            <Stat value={t.players.length} label={t.players.length === 1 ? "player" : "players"} />
            <Stat value={t.tables} label={t.tables === 1 ? "table" : "tables"} />
          </View>
          <Text variant="muted">Add players on the Players tab.</Text>
          {asking ? (
            <View className="gap-3" aria-live="polite">
              <Text className="text-body">{startQuestion(t)}</Text>
              <View className="flex-row flex-wrap gap-2">
                <Button size="lg" className="flex-1" onPress={begin} disabled={busy}>
                  <Text>Start</Text>
                </Button>
                <Button size="lg" variant="outline" className="flex-1" onPress={() => setAsking(false)} disabled={busy}>
                  <Text>Back</Text>
                </Button>
              </View>
            </View>
          ) : (
            <Button
              size="lg"
              variant={ready ? "default" : "secondary"}
              disabled={!ready}
              className={cn(!ready && "opacity-100")}
              onPress={() => {
                setProblem(null);
                setAsking(true);
              }}
            >
              <Text className={cn(!ready && "text-muted-foreground")}>{startLabel(t)}</Text>
            </Button>
          )}
        </View>
      ) : null}

      {v.phase === "done" ? (
        <View className="items-start gap-1 rounded-box border border-border bg-card px-4 py-6">
          <Overline className="text-primary">Finished</Overline>
          {v.standings[0] ? (
            <>
              <Text className="text-title font-bold tracking-tight" numberOfLines={2}>
                {v.standings[0].name}
              </Text>
              <Text variant="muted">won the event.</Text>
            </>
          ) : (
            <Text variant="h2">Play is over</Text>
          )}
        </View>
      ) : null}

      {v.phase === "running" ? (
        <View className="gap-3">
          <View className="gap-1">
            <View className="flex-row items-center gap-2">
              <Badge variant="live"><Text>Live</Text></Badge>
              <Overline>{`${v.tables.filter((c) => c.match).length} of ${v.tables.length} tables playing`}</Overline>
            </View>
            <Text variant="h1">Round {v.round}</Text>
            <Text variant="muted">Tap the player who won, then confirm.</Text>
          </View>
          <View className="flex-row items-start" style={{ gap: GRID_GAP }}>
            {columns.map((cells, ci) => (
              <ListCard key={ci} className="flex-1">
                {cells.map((cell, i) => {
                  const mine = pick && pick.matchId === cell.match.id ? pick : null;
                  return (
                    <MatchRowPick
                      key={cell.table}
                      table={cell.table}
                      match={cell.match}
                      pick={mine}
                      busy={busy}
                      last={i === cells.length - 1 && !(ci === columns.length - 1 && free.length > 0)}
                      onPick={(winnerId) => {
                        setProblem(null);
                        setPicked({ matchId: cell.match.id, winnerId });
                      }}
                      onConfirm={confirm}
                      onCancel={() => setPicked(null)}
                      confirmLabel={mine ? confirmWinnerLabel(t, mine.winnerId) : ""}
                    />
                  );
                })}
                {ci === columns.length - 1 && free.length > 0 ? <FreeTablesRow tables={free} /> : null}
              </ListCard>
            ))}
          </View>
          <Text variant="caption">
            Tables are called in draw order, lowest free table first. Moving a match to another table and fixing an older result are not available yet. Undo
            takes back the latest change.
          </Text>
        </View>
      ) : null}

      {v.phase === "running" ? (
        <Block title="Waiting for a table" aside={v.waiting.length > 0 ? `${v.waiting.length} waiting` : null}>
          <ListCard>
            {v.waiting.length === 0 ? (
              <ListRow last={!v.bye} dense>
                <Text variant="muted" className="shrink">
                  {v.waitingNote}
                </Text>
              </ListRow>
            ) : (
              v.waiting.map((m, i) => <QueueRow key={m.id} place={i + 1} a={m.a.name} b={m.b.name} last={i === v.waiting.length - 1 && !v.bye} />)
            )}
            {v.bye ? (
              <ListRow last dense>
                <Badge variant="muted"><Text>Bye</Text></Badge>
                <Text className="shrink">
                  <Text className="font-semibold">{v.bye}</Text> has the bye this round.
                </Text>
              </ListRow>
            ) : null}
          </ListCard>
        </Block>
      ) : null}

      {v.played.length > 0 ? (
        <Block title={`Results, round ${v.round}`} aside={`${v.played.length} done`}>
          <ListCard>
            {v.played.map((r, i) => (
              <ResultRow key={r.id} winner={r.winner} loser={r.loser} last={i === v.played.length - 1} />
            ))}
          </ListCard>
        </Block>
      ) : null}

      {v.draw ? (
        <Block title={`How round ${v.draw.round} was drawn`}>
          <ListCard>
            <ListRow last={false} dense>
              <Text variant="muted" className="shrink">
                Shuffled from the event&apos;s fixed seed, then paired from the top.
              </Text>
            </ListRow>
            {v.draw.pairs.map(([a, b], i) => (
              <ListRow key={`${i}-${a}-${b}`} last={i === v.draw!.pairs.length - 1 && !v.draw!.bye} className="min-h-11">
                <Num className="w-6 text-small text-muted-foreground">{i + 1}</Num>
                <Text className="shrink flex-1" numberOfLines={2}>
                  {a}
                  <Text className="text-muted-foreground"> vs </Text>
                  {b}
                </Text>
              </ListRow>
            ))}
            {v.draw.bye ? (
              <ListRow last dense className="min-h-11">
                <Text variant="muted">Bye: {v.draw.bye}</Text>
              </ListRow>
            ) : null}
          </ListCard>
        </Block>
      ) : null}

      {v.phase !== "setup" ? (
        <Block title="Standings">
          <ListCard>
            {v.standings.map((s, i) => (
              <StandingLine
                key={s.id}
                rank={ranks[i]}
                top={s.place != null && s.place <= 3 ? s.place : null}
                name={s.name}
                lives={s.lives}
                last={i === v.standings.length - 1}
                note={s.lives === 0 ? <Text variant="muted">Out</Text> : null}
              />
            ))}
          </ListCard>
        </Block>
      ) : null}
    </Screen>
  );
}

/** A count in scoreboard numerals over a quiet word: "12 players", "4 tables". */
function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View className="flex-1 gap-0.5 rounded-control bg-raised px-3 py-3">
      <Num className="text-title text-foreground">{value}</Num>
      <Text variant="muted">{label}</Text>
    </View>
  );
}

type PlayingCell = { table: number; match: MatchRow };

/** Narrowest a match row may be before a wide screen splits the rows into another card. */
const ROW_MIN = 340;

/** How many side-by-side cards the match rows take: one on a phone, more on a tablet. */
function rowColumns(width: number, matches: number): number {
  const fit = Math.floor((width - 2 * GRID_PADDING + GRID_GAP) / (ROW_MIN + GRID_GAP));
  return Math.max(1, Math.min(fit, tableGrid(width, matches).columns));
}

/** Rows split top to bottom into `n` cards, table order kept. Always at least one card. */
function splitColumns<T>(rows: T[], n: number): T[][] {
  const per = Math.max(1, Math.ceil(rows.length / n));
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += per) out.push(rows.slice(i, i + per));
  return out.length > 0 ? out : [[]];
}

/**
 * One match on a table, as the live view draws it: the table number on felt at the left, the two
 * players stacked. Tapping a player picks them (accent-soft fill, yellow check); the confirm bar
 * then opens under this row at full width.
 */
function MatchRowPick({
  table,
  match,
  pick,
  busy,
  last,
  onPick,
  onConfirm,
  onCancel,
  confirmLabel,
}: {
  table: number;
  match: MatchRow;
  pick: Pick | null;
  busy: boolean;
  last: boolean;
  onPick: (winnerId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel: string;
}) {
  const winner = pick ? (pick.winnerId === match.a.id ? match.a : match.b) : null;
  return (
    <View className={cn(!last && "border-b border-border", pick && "bg-raised")} aria-label={`Table ${table}, ${match.a.name} vs ${match.b.name}`}>
      <View className="flex-row gap-3 px-3 py-3">
        <TableTile table={table} />
        <View className="shrink flex-1 justify-center gap-1">
          <PickLine side={match.a} state={!pick ? "open" : pick.winnerId === match.a.id ? "picked" : "other"} onPress={() => onPick(match.a.id)} disabled={busy} />
          <PickLine side={match.b} state={!pick ? "open" : pick.winnerId === match.b.id ? "picked" : "other"} onPress={() => onPick(match.b.id)} disabled={busy} />
        </View>
      </View>
      {pick && winner ? (
        <View className="flex-row gap-2 px-3 pb-3" aria-live="polite">
          {/* "Confirm" and the winner's name on lines of their own, so a long name never cuts the button short. */}
          <Button onPress={onConfirm} disabled={busy} aria-label={confirmLabel} className="min-h-12 flex-1 flex-col gap-0 whitespace-normal px-3 py-2">
            <Text className="text-caption font-bold uppercase tracking-wider">Confirm</Text>
            <Text numberOfLines={2} className="text-center text-small font-bold whitespace-normal">
              {winner.name} wins
            </Text>
          </Button>
          <Button variant="ghost" onPress={onCancel} disabled={busy} className="min-h-12">
            <Text className="text-muted-foreground">Cancel</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}

/** One player of a match, the whole line a tap target: name left, lives as balls right. */
function PickLine({ side, state, onPress, disabled }: { side: Side; state: "open" | "picked" | "other"; onPress: () => void; disabled: boolean }) {
  const picked = state === "picked";
  return (
    <Pressable
      role="button"
      aria-selected={picked}
      aria-label={`${side.name}, ${livesWord(side.lives)}${picked ? ", picked to win" : ""}`}
      onPress={onPress}
      disabled={disabled}
      style={{ minHeight: MIN_TAP }}
      className={cn("-mx-2 flex-row items-center justify-between gap-2 rounded-control px-2", picked ? "bg-accent" : "active:bg-raised")}
    >
      <View className="shrink flex-row items-center gap-1.5">
        <Text className={cn("shrink text-body", state === "other" ? "text-muted-foreground" : "font-semibold text-foreground")} numberOfLines={1}>
          {side.name}
        </Text>
        {picked ? (
          <Text className="text-small font-bold text-primary" aria-hidden>
            ✓
          </Text>
        ) : null}
      </View>
      <View className="flex-row items-center gap-2">
        {side.lives === 1 ? <Text className="text-caption font-bold uppercase tracking-wider text-status-caution">Last life</Text> : null}
        <BallLives lives={side.lives} />
      </View>
    </Pressable>
  );
}

/** Every free table on one quiet line ("Table 3 · Free", "Tables 3, 4 · Free"), not a box each. */
function FreeTablesRow({ tables }: { tables: number[] }) {
  const words = `${tables.length === 1 ? "Table" : "Tables"} ${tables.join(", ")}`;
  return (
    <ListRow last dense>
      <View className="h-2 w-2 rounded-full bg-edge" aria-hidden />
      <Text variant="muted" className="shrink flex-1" numberOfLines={2}>
        {words} · Free
      </Text>
    </ListRow>
  );
}
