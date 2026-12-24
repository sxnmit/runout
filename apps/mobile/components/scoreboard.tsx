// The v1 look's pool pieces ("the hall at night"), shared by the player's live event screen
// and the director's Round and Payouts tabs: scoreboard numbers,
// table tiles on felt, lives as balls, status pills, receipt lines, empty and loading states.
// Only how things look lives here: every value is handed in, nothing is worked out.
import kit from "@runout/ui/kit.json";
import { View, type TextStyle } from "react-native";
import Svg, { Circle, Rect } from "react-native-svg";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** Scoreboard figures: every number lines up in columns, like Apple Sports or Sofascore. */
export const TABULAR: TextStyle = { fontVariant: ["tabular-nums"] };

/** A number set in tabular figures. */
export function Num({ className, children, ...props }: React.ComponentProps<typeof Text>) {
  return (
    <Text className={cn("font-bold", className)} style={TABULAR} {...props}>
      {children}
    </Text>
  );
}

/** Caps overline ("ROUND 3", "1ST"): 13 px, bold, wide tracking. Never above a button that says the same. */
export function Overline({ className, children, ...props }: React.ComponentProps<typeof Text>) {
  return (
    <Text className={cn("text-caption font-bold uppercase tracking-widest text-muted-foreground", className)} {...props}>
      {children}
    </Text>
  );
}

type PillTone = "live" | "next" | "ok" | "wait" | "caution";

const PILL: Record<PillTone, { box: string; text: string }> = {
  live: { box: "bg-accent", text: "text-primary" },
  next: { box: "border border-edge", text: "text-foreground" },
  ok: { box: "", text: "text-status-ok" },
  wait: { box: "bg-raised", text: "text-muted-foreground" },
  caution: { box: "border border-status-caution", text: "text-status-caution" },
};

/** A status word, never a button: LIVE (yellow, with a dot), Up next, Paid, Waiting, Last life. */
export function Pill({ tone, children, className }: { tone: PillTone; children: string; className?: string }) {
  const p = PILL[tone];
  return (
    <View className={cn("flex-row items-center gap-1.5 self-start rounded-full px-2.5 py-0.5", p.box, className)}>
      {tone === "live" ? <View className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden /> : null}
      <Text className={cn("text-caption font-bold uppercase tracking-wider", p.text)}>{children}</Text>
    </View>
  );
}

/** The table number on a felt tile, at the left edge of a match row. Felt only ever holds a table. */
export function TableTile({ table, size = "md" }: { table: number; size?: "md" | "lg" }) {
  return (
    <View
      className={cn("items-center justify-center rounded-control bg-felt", size === "lg" ? "w-16 self-stretch py-2" : "w-12 self-stretch py-1.5")}
      aria-hidden
    >
      <Text className="text-caption font-bold uppercase tracking-wider text-foreground">Table</Text>
      <Num className={cn("text-foreground", size === "lg" ? "text-title" : "text-subhead")}>{table}</Num>
    </View>
  );
}

// Whole class names, so Tailwind finds them: the true pool ball colours, 1 to 8.
const BALL = ["bg-ball-1", "bg-ball-2", "bg-ball-3", "bg-ball-4", "bg-ball-5", "bg-ball-6", "bg-ball-7", "bg-ball-8"];

/** Lives as pool balls with the count beside them, so nobody counts dots (design audit D20). */
export function BallLives({ lives, className }: { lives: number; className?: string }) {
  const shown = lives > 6 ? 1 : Math.min(lives, 6);
  return (
    <View className={cn("flex-row items-center gap-1", className)} accessible accessibilityLabel={`${lives} ${lives === 1 ? "life" : "lives"}`}>
      {Array.from({ length: shown }, (_, i) => (
        <View key={i} className={`h-3.5 w-3.5 items-center justify-center rounded-full border border-ball-ring ${BALL[i % BALL.length]}`}>
          <View className="h-1.5 w-1.5 rounded-full bg-ball-face" />
        </View>
      ))}
      <Num className="min-w-5 text-right text-body text-foreground">{lives}</Num>
    </View>
  );
}

/** One player line of a match: name left, lives right. The winner is ink with a yellow check, the loser muted. */
export function PlayerLine({
  name,
  lives,
  state = "playing",
  note,
}: {
  name: string;
  lives?: number;
  state?: "playing" | "won" | "lost";
  note?: React.ReactNode;
}) {
  return (
    <View className="min-h-9 flex-row items-center justify-between gap-2">
      <View className="shrink flex-row items-center gap-1.5">
        <Text className={cn("shrink text-body", state === "lost" ? "text-muted-foreground" : "font-semibold text-foreground")} numberOfLines={1}>
          {name}
        </Text>
        {state === "won" ? (
          <Text className="text-small font-bold text-primary" aria-hidden>
            ✓
          </Text>
        ) : null}
      </View>
      <View className="flex-row items-center gap-2">
        {note}
        {lives != null && lives > 0 ? <BallLives lives={lives} /> : null}
      </View>
    </View>
  );
}

/** A list of rows in one card, hairlines between them (no card inside a card). */
export function RowList({ children, className }: { children: React.ReactNode; className?: string }) {
  return <View className={cn("overflow-hidden rounded-box border border-border bg-card", className)}>{children}</View>;
}

/** A row of a RowList: 16 px in from the edge, a hairline under it unless it's the last. */
export function ListRow({ last, children, className }: { last: boolean; children: React.ReactNode; className?: string }) {
  return <View className={cn("min-h-12 flex-row items-center gap-3 px-4 py-2", !last && "border-b border-border", className)}>{children}</View>;
}

/** A section: an overline, an optional quiet line on its right, then what it holds. */
export function Block({ title, aside, children, className }: { title: string; aside?: string | null; children: React.ReactNode; className?: string }) {
  return (
    <View className={cn("gap-2", className)}>
      <View className="flex-row items-baseline justify-between gap-3">
        <Overline role="heading" aria-level={2}>
          {title}
        </Overline>
        {aside ? (
          <Text className="shrink text-right text-small text-muted-foreground" style={TABULAR}>
            {aside}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** A queued match: an outline row with a yellow left edge, its place in the queue first. */
export function QueueRow({ place, a, b, last }: { place: number; a: string; b: string; last: boolean }) {
  return (
    <View className={cn("min-h-12 flex-row items-center", !last && "border-b border-border")}>
      <View className="w-1 self-stretch bg-primary" aria-hidden />
      <Num className="w-10 text-center text-small text-muted-foreground">{place}</Num>
      <Text className="shrink flex-1 py-2 pr-4 text-body" numberOfLines={2}>
        <Text className="font-semibold">{a}</Text>
        <Text className="text-muted-foreground"> vs </Text>
        <Text className="font-semibold">{b}</Text>
      </Text>
    </View>
  );
}

/** A finished match of the round: "<winner> ✓ beat <loser>". */
export function ResultRow({ winner, loser, last }: { winner: string; loser: string; last: boolean }) {
  return (
    <ListRow last={last}>
      <Text className="shrink flex-1 text-body" numberOfLines={2}>
        <Text className="font-semibold text-foreground">{winner}</Text>
        <Text className="font-bold text-primary"> ✓ </Text>
        <Text className="text-muted-foreground">beat {loser}</Text>
      </Text>
    </ListRow>
  );
}

const RANK_TONE = ["text-primary", "text-foreground", "text-foreground"];

/** One standings line: rank, name, lives as balls, then a note on the right. Top three ranks stand out. */
export function StandingLine({
  rank,
  top,
  name,
  lives,
  note,
  last,
}: {
  rank: string | null;
  /** 1, 2 or 3 for the top three placed, else null. */
  top: number | null;
  name: string;
  lives: number;
  note: React.ReactNode;
  last: boolean;
}) {
  const out = lives === 0;
  return (
    <View className={cn("min-h-12 flex-row items-center gap-3 px-4", !last && "border-b border-border")}>
      <Num className={cn("w-10 text-small", top ? RANK_TONE[top - 1] : "text-muted-foreground")}>{rank ?? ""}</Num>
      <Text className={cn("shrink flex-1 text-body", out ? "text-muted-foreground" : "font-semibold text-foreground")} numberOfLines={1}>
        {name}
      </Text>
      {note}
      {out ? null : <BallLives lives={lives} />}
    </View>
  );
}

/** One line of a receipt: label left, the dollar amount right in tabular figures, never wrapped. */
export function ReceiptLine({
  label,
  amount,
  tone = "plain",
  last,
}: {
  label: string;
  amount: string;
  tone?: "plain" | "total" | "ok";
  last: boolean;
}) {
  return (
    <View className={cn("min-h-11 flex-row items-center justify-between gap-3 px-4 py-2", !last && "border-b border-border")}>
      <Text className={cn("shrink flex-1", tone === "total" ? "text-body font-semibold text-foreground" : "text-small text-muted-foreground")}>{label}</Text>
      <Num
        numberOfLines={1}
        className={cn(tone === "total" ? "text-subhead text-primary" : tone === "ok" ? "text-body text-status-ok" : "text-body text-foreground")}
      >
        {amount}
      </Num>
    </View>
  );
}

/** A meter: how much of something is done, as a filled bar. `share` is 0 to 1. */
export function Meter({ share, label }: { share: number; label: string }) {
  const pct = share <= 0 ? 0 : share >= 1 ? 100 : share * 100;
  return (
    <View
      className="h-2 overflow-hidden rounded-full bg-raised"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <View className={cn("h-2 rounded-full", pct >= 100 ? "bg-status-ok" : "bg-primary")} style={{ width: `${pct}%` }} />
    </View>
  );
}

/** A quiet line drawing of a pool table (rails and six pockets) for empty states. */
export function TableOutline({ width = 120 }: { width?: number }) {
  const h = width / 2;
  const r = width / 22;
  const pockets: [number, number][] = [
    [r, r],
    [width / 2, r * 0.8],
    [width - r, r],
    [r, h - r],
    [width / 2, h - r * 0.8],
    [width - r, h - r],
  ];
  return (
    <Svg width={width} height={h} viewBox={`0 0 ${width} ${h}`} aria-hidden>
      <Rect x={r / 2} y={r / 2} width={width - r} height={h - r} rx={r * 1.6} fill="none" stroke={kit.color.line} strokeWidth={2} />
      <Rect x={r * 2} y={r * 2} width={width - r * 4} height={h - r * 4} rx={r} fill="none" stroke={kit.color.line} strokeWidth={1.5} />
      {pockets.map(([x, y]) => (
        <Circle key={`${x}-${y}`} cx={x} cy={y} r={r * 0.75} fill={kit.color.line} />
      ))}
    </Svg>
  );
}

/** What's missing, in one sentence, and one quiet line on what to do. At most one button, handed in. */
export function EmptyState({ title, hint, action }: { title: string; hint?: string | null; action?: React.ReactNode }) {
  return (
    <View className="items-center gap-3 px-4 py-8" accessibilityLiveRegion="polite">
      <TableOutline />
      <Text className="text-center text-subhead font-semibold text-foreground">{title}</Text>
      {hint ? <Text className="text-center text-small text-muted-foreground">{hint}</Text> : null}
      {action}
    </View>
  );
}

/** Grey shapes of a list while it loads, not the word Loading. Screen readers hear `label`. */
export function SkeletonRows({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <View className="gap-6" accessible accessibilityLabel={label} aria-busy accessibilityLiveRegion="polite">
      <View className="gap-2">
        <View className="h-3 w-24 rounded-full bg-raised" />
        <View className="h-7 w-56 rounded-control bg-raised" />
        <View className="h-3 w-40 rounded-full bg-raised" />
      </View>
      <View className="h-11 rounded-control bg-raised" />
      <View className="overflow-hidden rounded-box border border-border bg-card">
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} className={cn("flex-row items-center gap-3 px-4 py-3", i < rows - 1 && "border-b border-border")}>
            <View className="h-12 w-12 rounded-control bg-raised" />
            <View className="flex-1 gap-2">
              <View className="h-3.5 w-3/4 rounded-full bg-raised" />
              <View className="h-3.5 w-1/2 rounded-full bg-raised" />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
