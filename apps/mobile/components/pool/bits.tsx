// Small pieces the v1 look uses on many screens (/tmp/team/design/v1-look.md): the caps overline,
// tabular numbers, a section head, list rows with hairline dividers, empty states with the table
// drawing, and grey loading shapes. Built from the kit's Reusables parts and kit colours only.
// This is the one home of these pieces: Home, rankings, the live event and the director screens
// all use them (the pool-only pieces, like lives as balls and table tiles, are in ../scoreboard).
import { ChevronRight } from "lucide-react-native";
import { Pressable, View, type TextStyle } from "react-native";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { TableOutline } from "./table-outline";

/** Numbers line up like a scoreboard (tabular figures). */
export const TABULAR: TextStyle = { fontVariant: ["tabular-nums"] };

/** "ROUND 3", "NEXT UP": caption, bold caps, wide tracking. Never above a button saying the same. */
export function Overline({ className, children, ...props }: React.ComponentProps<typeof Text>) {
  return (
    <Text className={cn("text-caption font-bold uppercase tracking-widest text-muted-foreground", className)} {...props}>
      {children}
    </Text>
  );
}

/** A number in tabular figures. */
export function Num({ className, style, ...props }: React.ComponentProps<typeof Text>) {
  return <Text className={cn("font-bold", className)} style={[TABULAR, style]} {...props} />;
}

/**
 * A section's head: its name at subhead size and, at the right, one quiet action or a quiet
 * line of text (a count, a total).
 */
export function SectionHead({
  title,
  action,
  aside,
}: {
  title: string;
  action?: { label: string; spoken?: string; onPress: () => void };
  aside?: string | null;
}) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3">
      <Text variant="h2" className="min-w-0 flex-1" numberOfLines={1}>
        {title}
      </Text>
      {action ? (
        <Button variant="ghost" size="sm" className="-mr-3" onPress={action.onPress} accessibilityLabel={action.spoken}>
          <Text className="text-muted-foreground">{action.label}</Text>
        </Button>
      ) : aside ? (
        <Text className="shrink text-right text-small text-muted-foreground" style={TABULAR}>
          {aside}
        </Text>
      ) : null}
    </View>
  );
}

/** A section: its head, then what it holds. */
export function Block({ title, aside, children, className }: { title: string; aside?: string | null; children: React.ReactNode; className?: string }) {
  return (
    <View className={cn("gap-2", className)}>
      <SectionHead title={title} aside={aside} />
      {children}
    </View>
  );
}

/** One card holding a list, rows split by hairlines (no card inside a card). */
export function ListCard({ children, className, ...props }: React.ComponentProps<typeof Card>) {
  return (
    <Card className={cn("gap-0 overflow-hidden py-0", className)} {...props}>
      {children}
    </Card>
  );
}

type RowShape = {
  /** The last row of its card draws no hairline under it. */
  last?: boolean;
  /** 48 px rows for dense lists (standings, a round's lines); 56 px otherwise. */
  dense?: boolean;
  className?: string;
};

type TitledRow = RowShape & {
  title: string;
  detail?: string | null;
  lead?: React.ReactNode;
  trail?: React.ReactNode;
  onPress?: () => void;
  label: string;
  role?: "link" | "button";
  children?: never;
};

type OpenRow = RowShape & {
  /** A row whose body is laid out by the screen (a note, a pill and a name, a bye). */
  children: React.ReactNode;
  title?: never;
  label?: never;
  onPress?: never;
};

/**
 * One row of a list: an optional block at the left (a time, a rank, a table tile), a title, a
 * line under it, an optional value at the right and a chevron when it opens something. Or, given
 * children, the same row shape around the screen's own body.
 */
export function ListRow(props: TitledRow | OpenRow) {
  const { last, dense, className } = props;
  const shape = cn(
    "flex-row items-center gap-3 px-4",
    dense ? "min-h-12 py-2" : "min-h-14 py-3",
    !last && "border-b border-border",
    className,
  );
  if (props.children !== undefined) {
    return <View className={shape}>{props.children}</View>;
  }
  const { title, detail, lead, trail, onPress, label, role = "link" } = props as TitledRow;
  const body = (
    <>
      {lead}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-semibold text-body" numberOfLines={2}>
          {title}
        </Text>
        {detail ? (
          <Text variant="muted" numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trail}
      {onPress ? <Icon as={ChevronRight} size={18} className="text-muted-foreground" /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View className={shape} accessible aria-label={label}>
        {body}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} role={role} accessibilityLabel={label} className={cn(shape, "active:bg-raised")}>
      {body}
    </Pressable>
  );
}

/** Grey rows in the shape of a list while it loads, read out as one "Loading ..." line. */
export function LoadingRows({ label, rows = 3, lead = false }: { label: string; rows?: number; lead?: boolean }) {
  return (
    <View aria-busy aria-label={label} role="progressbar">
      <LoadingRowShapes rows={rows} lead={lead} />
    </View>
  );
}

function LoadingRowShapes({ rows, lead }: { rows: number; lead: boolean }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} className={cn("min-h-14 flex-row items-center gap-3 px-4 py-3", i < rows - 1 && "border-b border-border")}>
          {lead ? <Skeleton className="h-9 w-14" /> : null}
          <View className="flex-1 gap-2">
            <Skeleton className={cn("h-4", ["w-3/4", "w-2/3", "w-1/2"][i % 3])} />
            <Skeleton className="h-3 w-1/3" />
          </View>
        </View>
      ))}
    </>
  );
}

/**
 * A whole screen while it loads: grey shapes of a title block, the tab row and a list card, not
 * the word Loading. Screen readers hear `label`.
 */
export function LoadingScreen({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <View className="gap-6" aria-busy aria-label={label} role="progressbar">
      <View className="gap-2">
        <Skeleton className="h-3 w-24 rounded-full" />
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-3 w-40 rounded-full" />
      </View>
      <Skeleton className="h-11" />
      <ListCard>
        <LoadingRowShapes rows={rows} lead />
      </ListCard>
    </View>
  );
}

/**
 * Nothing to show, or something went wrong: the table drawing, one sentence saying what is
 * missing, one quiet line on what to do, and at most one button. `main` makes that button the
 * screen's one yellow next step (a dead end like "We can't find this event"); otherwise it is quiet.
 */
export function EmptyState({
  title,
  message,
  action,
  alert = false,
  drawing = true,
}: {
  title: string;
  message?: string | null;
  action?: { label: string; onPress: () => void; disabled?: boolean; main?: boolean } | null;
  alert?: boolean;
  drawing?: boolean;
}) {
  return (
    <View className="items-center gap-3 px-4 py-6" aria-live="polite">
      {drawing ? <TableOutline width={112} /> : null}
      <Text role={alert ? "alert" : "heading"} aria-level={alert ? undefined : 3} className="text-center font-semibold text-subhead">
        {title}
      </Text>
      {message ? <Text className="text-center text-small text-muted-foreground">{message}</Text> : null}
      {action ? (
        action.main ? (
          <Button size="lg" onPress={action.onPress} disabled={action.disabled} className="mt-1 self-stretch">
            <Text>{action.label}</Text>
          </Button>
        ) : (
          <Button variant="outline" size="sm" onPress={action.onPress} disabled={action.disabled} className="mt-1">
            <Text>{action.label}</Text>
          </Button>
        )
      ) : null}
    </View>
  );
}
