// The v1 look's pool pieces ("the hall at night"), shared by the player's live event screen
// and the director's Round and Payouts tabs: table tiles on felt, lives as balls, match and
// standings lines, the queue, receipt lines and the money meter. The general pieces (numbers,
// overlines, section heads, list cards and rows, empty and loading states) live in pool/bits,
// and status pills are the kit Badge (components/ui/badge).
// Only how things look lives here: every value is handed in, nothing is worked out.
import { View } from "react-native";
import { ListRow, Num } from "@/components/pool/bits";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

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

/**
 * Lives as pool balls with the count beside them, so nobody counts dots (design audit D20). The
 * balls are 16 px (review 2: 14 px read as dots next to the numeral).
 */
export function BallLives({ lives, className }: { lives: number; className?: string }) {
  const shown = lives > 6 ? 1 : Math.min(lives, 6);
  return (
    <View className={cn("flex-row items-center gap-1", className)} accessible accessibilityLabel={`${lives} ${lives === 1 ? "life" : "lives"}`}>
      {Array.from({ length: shown }, (_, i) => (
        <View key={i} className={`h-4 w-4 items-center justify-center rounded-full border border-ball-ring ${BALL[i % BALL.length]}`}>
          <View className="h-2 w-2 rounded-full bg-ball-face" />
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
    <ListRow last={last} dense>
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
      {/* The font's own figures, not tabular: a lone tabular 1 gets a flag and a foot (review 3). */}
      <Text className={cn("w-10 text-small font-bold", top ? RANK_TONE[top - 1] : "text-muted-foreground")}>{rank ?? ""}</Text>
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
  /** "total" is the screen's yellow money total; "strong" the same weight in ink, where yellow is already used. */
  tone?: "plain" | "total" | "strong" | "ok";
  last: boolean;
}) {
  const heavy = tone === "total" || tone === "strong";
  return (
    <View className={cn("min-h-11 flex-row items-center justify-between gap-3 px-4 py-2", !last && "border-b border-border")}>
      <Text className={cn("shrink flex-1", heavy ? "text-body font-semibold text-foreground" : "text-small text-muted-foreground")}>{label}</Text>
      <Num
        numberOfLines={1}
        className={cn(tone === "total" ? "text-subhead text-primary" : tone === "strong" ? "text-subhead text-foreground" : tone === "ok" ? "text-body text-status-ok" : "text-body text-foreground")}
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
