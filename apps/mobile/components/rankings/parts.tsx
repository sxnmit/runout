// The rankings screens' pieces, built from the kit's React Native Reusables parts (Button,
// Card, Text, Input, Badge, Avatar, Separator) and kit colours only. The words come from ./model.ts.
// v1 look (Dec 24, /tmp/team/design/v1-look.md "Standings" and "Player profile and rankings"):
// a dense standings table with tabular numbers, the top three ranks marked, a profile hero with
// the rating in display numerals, and match rows that show the result at a glance.
import { router } from "expo-router";
import { ArrowDown, ArrowUp, Check, ChevronLeft } from "lucide-react-native";
import { cssInterop } from "nativewind";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Line, Polyline, Text as SvgText, type LineProps, type PolylineProps, type TextProps as SvgTextProps } from "react-native-svg";
import type { LeaderboardRow, ProfileHistoryPoint } from "@runout/api/rankings";
import { EmptyState, LoadingRows, Num, Overline, TABULAR } from "@/components/pool/bits";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { sendAppeal } from "./calls";
import { APPEAL_SENT, canAppeal, chartOf, gamesText, initials, lastChange, MAX_REASON, matchLine, NOT_FARGO, privacyText, PROVISIONAL_NOTE } from "./model";

// Kit colours reach the drawing by class (stroke-primary), as text takes them, so no colour
// value is written here (NativeWind's documented setup for react-native-svg).
cssInterop(Svg, { className: { target: "style", nativeStyleToProp: { width: true, height: true } } });
cssInterop(Polyline, { className: { target: false, nativeStyleToProp: { stroke: true, fill: true } } });
cssInterop(Line, { className: { target: false, nativeStyleToProp: { stroke: true } } });
cssInterop(SvgText, { className: { target: false, nativeStyleToProp: { fill: true } } });
// The same parts, typed to take the class cssInterop now reads.
type Classed<P> = React.ComponentType<P & { className?: string }>;
const ChartLine = Line as unknown as Classed<LineProps>;
const ChartPolyline = Polyline as unknown as Classed<PolylineProps>;
const ChartText = SvgText as unknown as Classed<SvgTextProps>;

/**
 * Back to the leaderboard, for a screen opened straight from a link. With a screen underneath,
 * the shared stack header's Back already does it, so this hides rather than showing two Backs.
 */
export function BackButton({ label = "Leaderboard" }: { label?: string }) {
  if (router.canGoBack()) return null;
  return (
    <Button variant="ghost" size="sm" className="-ml-3 self-start" aria-label={`Back to ${label.toLowerCase()}`} onPress={() => router.replace("/rankings")}>
      <Icon as={ChevronLeft} size={20} className="text-primary" />
      <Text>{label}</Text>
    </Button>
  );
}

export function FargoNote() {
  return <Text variant="caption">{NOT_FARGO}</Text>;
}

/** Refused, offline or empty: the table drawing, a title, the words and maybe Try again. */
export function StateCard({ title, message, onRetry, busy }: { title: string; message?: string; onRetry?: () => void; busy?: boolean }) {
  return (
    <Card className="py-2">
      <EmptyState title={title} message={message} action={onRetry ? { label: busy ? "Trying again" : "Try again", onPress: onRetry, disabled: busy } : null} />
    </Card>
  );
}

/** Grey rows in the leaderboard's shape while it loads. */
export function LoadingCard({ label, rows = 6 }: { label: string; rows?: number }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <LoadingRows label={label} rows={rows} lead />
    </Card>
  );
}

/** A yes-or-no filter: a round chip with a check when on. */
export function Chip({ label, selected, onPress, kind = "radio" }: { label: string; selected: boolean; onPress: () => void; kind?: "radio" | "checkbox" }) {
  return (
    <Button
      variant="outline"
      size="sm"
      role={kind}
      aria-checked={selected}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      className={cn("rounded-full", selected ? "border-foreground bg-raised" : "border-border bg-transparent")}
    >
      {kind === "checkbox" ? (
        <View className={cn("h-5 w-5 items-center justify-center rounded-full border", selected ? "border-foreground bg-foreground" : "border-input")}>
          {selected ? <Icon as={Check} size={14} className="text-background" /> : null}
        </View>
      ) : null}
      <Text className={selected ? "text-foreground" : "text-muted-foreground"}>{label}</Text>
    </Button>
  );
}

export function ProvisionalTag() {
  return (
    <Badge variant="outline">
      <Text>Provisional</Text>
    </Badge>
  );
}

/**
 * Rank 1 yellow, 2 ink, 3 muted, all at subhead size and bold, so the podium stands apart from
 * the rest (body size, muted, regular weight).
 */
const RANK_TONE = ["text-subhead text-primary", "text-subhead text-foreground", "text-subhead text-muted-foreground"];
const RANK_REST = "text-body font-normal text-muted-foreground";

/**
 * Column widths that fit a 390 px phone with room to spare: rank 32 and rating 72 (its head
 * "RATING" in caps never wraps); the player takes what is left, with the games played on a second
 * line under the name (review 2: one-line rows looked thin, and Home's top three had a bare games
 * number with no head over it).
 */
const COL = { rank: "w-8", rating: "w-[72px]" };

/** The standings table's column heads, read by sight only (each row speaks for itself). */
export function LeaderHead() {
  return (
    <View aria-hidden className="flex-row items-center gap-3 border-b border-border px-4 pb-2 pt-3">
      <Overline className={cn(COL.rank, "text-right")} numberOfLines={1}>
        #
      </Overline>
      <Overline className="min-w-0 flex-1" numberOfLines={1}>
        Player
      </Overline>
      <Overline className={cn(COL.rating, "text-right")} numberOfLines={1}>
        Rating
      </Overline>
    </View>
  );
}

export function LeaderRowItem({ row, last }: { row: LeaderboardRow; last: boolean }) {
  const games = `${row.games} ${row.games === 1 ? "game" : "games"}`;
  return (
    <Pressable
      role="link"
      aria-label={`Rank ${row.rank}, ${row.name}, rating ${row.rating}, ${games}${row.provisional ? ", provisional" : ""}`}
      onPress={() => router.push(`/rankings/players/${encodeURIComponent(row.playerId)}`)}
      className={cn("min-h-14 flex-row items-center gap-3 px-4 py-2.5 active:bg-raised", !last && "border-b border-border")}
    >
      {/* The font's own figures, not tabular: a lone tabular 1 gets a flag and a foot (review 3). */}
      <Text className={cn(COL.rank, "text-right font-bold", RANK_TONE[row.rank - 1] ?? RANK_REST)} numberOfLines={1}>
        {row.rank}
      </Text>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-semibold text-body" numberOfLines={1}>
          {row.name}
        </Text>
        <Text className="text-small text-muted-foreground" style={TABULAR} numberOfLines={1}>
          {games}
          {row.provisional ? " · Provisional" : ""}
        </Text>
      </View>
      <Num className={cn(COL.rating, "text-right text-subhead text-foreground")} numberOfLines={1}>
        {row.rating}
      </Num>
    </Pressable>
  );
}

/**
 * The player page's hero: initials on felt and the name, then the rank as the one big thing
 * ("#1" in display numerals, yellow) with the Runout rating beside it in ink, and the rating's
 * last move. Without a rank (provisional, or past the board's top 100) the rating leads instead.
 */
export function ProfileHero({
  name,
  rating,
  games,
  provisional,
  history,
  rank,
}: {
  name: string;
  rating: number;
  games: number;
  provisional: boolean;
  history: ProfileHistoryPoint[];
  rank: number | null;
}) {
  const move = lastChange(history);
  return (
    <Card className="gap-5 py-5" aria-label={`${rank ? `Rank ${rank}, ` : ""}Runout rating ${rating}, ${gamesText(games)}${provisional ? ", provisional" : ""}`}>
      <View className="flex-row items-center gap-4 px-4">
        <Avatar initials={initials(name)} size={64} />
        <Text variant="h1" className="min-w-0 flex-1" numberOfLines={2}>
          {name}
        </Text>
      </View>
      <View className="flex-row items-end justify-between gap-3 px-4">
        <View className="flex-row items-end gap-5">
          {rank ? (
            <View className="gap-0.5">
              <Overline>Rank</Overline>
              <Num className="tracking-tight text-display text-primary">#{rank}</Num>
            </View>
          ) : null}
          <View className="gap-0.5">
            <Overline>Runout rating</Overline>
            <Num className={cn("tracking-tight text-foreground", rank ? "pb-1 text-title" : "text-display")}>{rating}</Num>
          </View>
        </View>
        {move ? (
          <View className="items-end gap-0.5 pb-1.5" aria-label={`${move.text} in the last match`}>
            <View className="flex-row items-center gap-1">
              <Icon as={move.up ? ArrowUp : ArrowDown} size={18} className={move.up ? "text-status-ok" : "text-muted-foreground"} />
              <Num className={cn("text-subhead", move.up ? "text-status-ok" : "text-muted-foreground")}>{move.text}</Num>
            </View>
            <Text variant="caption">last match</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row flex-wrap items-center gap-2 px-4">
        <Text variant="muted">{gamesText(games)}</Text>
        {provisional && <ProvisionalTag />}
      </View>
      {provisional && <Text className="-mt-2 px-4 text-small text-muted-foreground">{PROVISIONAL_NOTE}</Text>}
    </Card>
  );
}

/** One number of the record, scoreboard style: the figure big, its name small above. */
export function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <View className="min-w-24 flex-1 gap-1 px-4 py-3" aria-label={`${label}: ${value}`}>
      <Overline>{label}</Overline>
      <Num className="text-title text-foreground" numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Num>
    </View>
  );
}

/** Wins and losses as W and L blocks, newest first: W in green, L muted, both on raised (Sofascore form). */
export function FormRow({ recent }: { recent: ("W" | "L")[] }) {
  return (
    <View className="flex-row flex-wrap gap-1.5" role="list" aria-label={`Recent results, newest first: ${recent.map((r) => (r === "W" ? "won" : "lost")).join(", ")}`}>
      {recent.map((r, i) => (
        <View key={i} role="listitem" className="h-9 w-9 items-center justify-center rounded-control bg-raised">
          <Text className={cn("font-bold text-small", r === "W" ? "text-status-ok" : "text-muted-foreground")}>{r}</Text>
        </View>
      ))}
    </View>
  );
}

const CHART_HEIGHT = 140;

/** The rating after each rated match, oldest on the left. */
export function RatingChart({ history }: { history: ProfileHistoryPoint[] }) {
  const [width, setWidth] = useState(0);
  const chart = chartOf(history, width, CHART_HEIGHT);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rating over time</CardTitle>
        <CardDescription>After each rated match, oldest on the left</CardDescription>
      </CardHeader>
      <CardContent>
        <View onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} style={{ height: CHART_HEIGHT }} role="img" aria-label={chart?.label ?? "Rating chart"}>
          {chart && (
            <Svg width={width} height={CHART_HEIGHT} aria-hidden>
              <ChartLine x1={chart.left} x2={chart.right} y1={chart.baseline} y2={chart.baseline} className="stroke-border" strokeWidth={1} />
              <ChartText x={0} y={chart.yHi + 4} fontSize={12} className="fill-muted-foreground">
                {String(chart.hi)}
              </ChartText>
              <ChartText x={0} y={chart.yLo + 4} fontSize={12} className="fill-muted-foreground">
                {String(chart.lo)}
              </ChartText>
              <ChartPolyline points={chart.polyline} className="fill-transparent stroke-primary" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
            </Svg>
          )}
        </View>
      </CardContent>
    </Card>
  );
}

export function MatchRow({ h, mine, now, last }: { h: ProfileHistoryPoint; mine: boolean; now: number; last: boolean }) {
  const [open, setOpen] = useState(false);
  const line = matchLine(h);
  return (
    <View className={cn("gap-2 px-4 py-3", !last && "border-b border-border")} role="listitem">
      <View className="flex-row items-center gap-3" aria-label={line.spoken}>
        <View aria-hidden className="h-9 w-9 items-center justify-center rounded-control bg-raised">
          <Text className={cn("font-bold text-small", h.won ? "text-status-ok" : "text-muted-foreground")}>{h.won ? "W" : "L"}</Text>
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-1">
            <Text className={cn("font-semibold", h.won ? "text-foreground" : "text-muted-foreground")}>{line.result}</Text>
            <Text className="text-muted-foreground">vs</Text>
            {line.opponentId ? (
              <Pressable role="link" hitSlop={10} onPress={() => router.push(`/rankings/players/${encodeURIComponent(line.opponentId!)}`)}>
                <Text className="font-semibold text-foreground no-underline">
                  {line.opponent}
                </Text>
              </Pressable>
            ) : (
              <Text className="text-muted-foreground">{line.opponent}</Text>
            )}
          </View>
          <Text variant="caption" style={TABULAR}>
            {line.detail}
          </Text>
          {h.corrected && (
            <Badge variant="muted" className="mt-1">
              <Text>Corrected by the venue</Text>
            </Badge>
          )}
        </View>
        <Num className={cn("text-body", line.up ? "text-status-ok" : "text-muted-foreground")}>{line.change}</Num>
      </View>
      {canAppeal(h, mine, now) &&
        (open ? (
          <AppealForm matchId={h.matchId} onClose={() => setOpen(false)} />
        ) : (
          <Button variant="link" size="sm" className="self-start px-0" onPress={() => setOpen(true)}>
            <Text>Something wrong with this result?</Text>
          </Button>
        ))}
    </View>
  );
}

function AppealForm({ matchId, onClose }: { matchId: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const errorId = `appeal-${matchId}`;
  if (state.done) {
    return (
      <Text variant="small" aria-live="polite">
        {APPEAL_SENT}
      </Text>
    );
  }
  return (
    <View className="gap-2">
      <Text variant="label" nativeID={`${errorId}-label`}>
        What&apos;s wrong with this result?
      </Text>
      <Input
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={MAX_REASON}
        className="min-h-20"
        textAlignVertical="top"
        aria-labelledby={`${errorId}-label`}
        aria-invalid={!!state.error}
        placeholder="For example: I won this match 7 to 5"
      />
      {state.error && (
        <Text variant="small" className="text-destructive" role="alert" nativeID={errorId}>
          {state.error}
        </Text>
      )}
      <View className="flex-row gap-2">
        <Button
          size="sm"
          disabled={state.busy}
          onPress={async () => {
            setState({ busy: true, error: null, done: false });
            const r = await sendAppeal(api, matchId, reason);
            setState({ busy: false, error: r.ok ? null : r.message, done: r.ok });
          }}
        >
          <Text>{state.busy ? "Sending" : "Send appeal"}</Text>
        </Button>
        <Button size="sm" variant="outline" onPress={onClose} disabled={state.busy}>
          <Text>Cancel</Text>
        </Button>
      </View>
    </View>
  );
}

/** Opt in or out of public leaderboards (Law 25: off until the player turns it on). */
export function PrivacyCard({ isPublic, busy, error, onToggle }: { isPublic: boolean; busy: boolean; error: string | null; onToggle: () => void }) {
  const words = privacyText(isPublic);
  return (
    <Card aria-label="Public rankings">
      <CardHeader>
        <CardTitle>Public rankings</CardTitle>
        <CardDescription>{words.body}</CardDescription>
      </CardHeader>
      {error && (
        <CardContent>
          <Text variant="small" className="text-destructive" role="alert">
            {error}
          </Text>
        </CardContent>
      )}
      <CardFooter>
        <Button variant={isPublic ? "outline" : "default"} onPress={onToggle} disabled={busy}>
          <Text>{busy ? "Saving" : words.action}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}
