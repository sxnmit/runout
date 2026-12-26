// The rankings screens' pieces, built from the kit's React Native Reusables parts (Button,
// Card, Text, Input) and kit colours only. The words come from ./model.ts.
import { router } from "expo-router";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { cssInterop } from "nativewind";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Line, Polyline, Text as SvgText, type LineProps, type PolylineProps, type TextProps as SvgTextProps } from "react-native-svg";
import type { LeaderboardRow, MyAppealReply, ProfileHistoryPoint } from "@runout/api/rankings";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { sendAppeal } from "./calls";
import { STATUS_LABEL, STATUS_TONE } from "./appeals";
import { APPEAL_SENT, canAppeal, chartOf, MAX_REASON, matchLine, NOT_FARGO, ONLY_YOU, privacyText } from "./model";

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

/** Back to where the person came from, or to the leaderboard when the screen was opened by a link. */
export function BackButton({ label = "Leaderboard" }: { label?: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start px-0"
      aria-label={`Back to ${label.toLowerCase()}`}
      onPress={() => (router.canGoBack() ? router.back() : router.replace("/rankings"))}
    >
      <Icon as={ChevronLeft} size={18} />
      <Text>{label}</Text>
    </Button>
  );
}

export function FargoNote() {
  return <Text variant="caption">{NOT_FARGO}</Text>;
}

/** Loading, refused, offline or empty: one card with a title, the words and maybe Try again. */
export function StateCard({ title, message, onRetry, busy }: { title: string; message?: string; onRetry?: () => void; busy?: boolean }) {
  return (
    <Card aria-live="polite">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {message ? <CardDescription>{message}</CardDescription> : null}
      </CardHeader>
      {onRetry && (
        <CardFooter>
          <Button variant="outline" onPress={onRetry} disabled={busy}>
            <Text>Try again</Text>
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}

/** One choice in a row of filters. A radio for the game, a checkbox for provisional. */
export function Chip({ label, selected, onPress, kind = "radio" }: { label: string; selected: boolean; onPress: () => void; kind?: "radio" | "checkbox" }) {
  return (
    <Button
      variant={selected ? "default" : "outline"}
      size="sm"
      role={kind}
      aria-checked={selected}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      className="rounded-full"
    >
      <Text>{label}</Text>
    </Button>
  );
}

export function ProvisionalTag() {
  return (
    <View className="rounded-full border border-input px-2">
      <Text variant="caption">Provisional</Text>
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
      className={cn("min-h-14 flex-row items-center gap-3 px-4 py-2 active:bg-accent", !last && "border-b border-border")}
    >
      <Text className="w-8 text-right font-semibold text-muted-foreground">{row.rank}</Text>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-semibold" numberOfLines={1}>
          {row.name}
        </Text>
        <View className="flex-row items-center gap-2">
          <Text variant="caption">{games}</Text>
          {row.provisional && <ProvisionalTag />}
        </View>
      </View>
      <Text className="font-bold text-subhead">{row.rating}</Text>
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}

export function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <View className="min-w-24 flex-1 gap-1 rounded-box border border-border bg-card px-3 py-2" aria-label={`${label}: ${value}`}>
      <Text variant="caption">{label}</Text>
      <Text className="font-semibold">{value}</Text>
    </View>
  );
}

/** Wins and losses as W and L blocks, newest first. */
export function FormRow({ recent }: { recent: ("W" | "L")[] }) {
  return (
    <View className="flex-row flex-wrap gap-1" role="list" aria-label={`Recent results, newest first: ${recent.map((r) => (r === "W" ? "won" : "lost")).join(", ")}`}>
      {recent.map((r, i) => (
        <View key={i} role="listitem" className={cn("h-8 w-8 items-center justify-center rounded-control", r === "W" ? "bg-primary" : "bg-secondary")}>
          <Text className={cn("font-semibold text-small", r === "W" ? "text-primary-foreground" : "text-muted-foreground")}>{r}</Text>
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

export function MatchRow({
  h,
  mine,
  now,
  last,
  appeal,
  onAppealed,
}: {
  h: ProfileHistoryPoint;
  mine: boolean;
  now: number;
  last: boolean;
  /** The player's own appeal on this match, if they made one: shown instead of the appeal link. */
  appeal?: MyAppealReply;
  onAppealed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const line = matchLine(h);
  return (
    <View className={cn("gap-2 px-4 py-3", !last && "border-b border-border")} role="listitem">
      <View className="flex-row items-start gap-3" aria-label={line.spoken}>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-1">
            <Text className="font-semibold">{line.result}</Text>
            <Text>against</Text>
            {line.opponentId ? (
              <Pressable role="link" hitSlop={10} onPress={() => router.push(`/rankings/players/${encodeURIComponent(line.opponentId!)}`)}>
                <Text className="font-semibold text-primary underline">{line.opponent}</Text>
              </Pressable>
            ) : (
              <Text className="text-muted-foreground">{line.opponent}</Text>
            )}
          </View>
          <Text variant="caption">{line.detail}</Text>
          {h.corrected && (
            <View className="self-start rounded-full bg-accent px-2">
              <Text variant="caption" className="text-accent-foreground">
                Corrected by the venue
              </Text>
            </View>
          )}
        </View>
        <Text className={cn("font-semibold", line.up ? "text-status-ok" : "text-destructive")}>{line.change}</Text>
      </View>
      {mine && appeal ? (
        <Badge variant={STATUS_TONE[appeal.status]} aria-label={`Your appeal: ${STATUS_LABEL[appeal.status].toLowerCase()}`}>
          <Text>Appeal {STATUS_LABEL[appeal.status].toLowerCase()}</Text>
        </Badge>
      ) : (
        canAppeal(h, mine, now) &&
        (open ? (
          <AppealForm matchId={h.matchId} onClose={() => setOpen(false)} onSent={onAppealed} />
        ) : (
          <Button variant="link" size="sm" className="self-start px-0" onPress={() => setOpen(true)}>
            <Text>Something wrong with this result?</Text>
          </Button>
        ))
      )}
    </View>
  );
}

function AppealForm({ matchId, onClose, onSent }: { matchId: string; onClose: () => void; onSent?: () => void }) {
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
            if (r.ok) onSent?.();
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
    // Off public leaderboards, the card stands out: it is the one thing a stranger never sees.
    <Card aria-label="Public rankings" className={isPublic ? undefined : "border-primary"}>
      <CardHeader>
        <CardTitle>Public rankings</CardTitle>
        {!isPublic && <Text className="font-semibold">{ONLY_YOU}</Text>}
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
