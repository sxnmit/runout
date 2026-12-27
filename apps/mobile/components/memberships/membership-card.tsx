// One membership in Me > My memberships: the hall (a yellow ball mark while it runs), the plan,
// a status pill, the date that matters shown big (renews, ends, paid through, ended) with how far
// off it is, one line of what else to know, and what can be done. No state of its own: each
// button hands the row's id to the screen, which opens the confirm sheet (cancel, remove) or
// sends the resume.
import { View } from "react-native";
// The kit's status pill. preview/v1-look moves it to @/components/ui/badge (same ok, caution and
// outline variants); repoint this import when that lands.
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { MyMembership, RowView, Tone } from "@/lib/memberships";
import { cn } from "@/lib/utils";

/** The pill for each tone. Danger has no kit pill, so it is an outline drawn in the danger colour. */
const PILL: Record<Tone, { variant: "ok" | "caution" | "outline"; box?: string; text?: string }> = {
  good: { variant: "ok" },
  wait: { variant: "caution" },
  bad: { variant: "outline", box: "border-status-danger", text: "text-status-danger" },
  muted: { variant: "outline" },
};

/** The strip beside the date, in the row's tone. */
const RAIL: Record<Tone, string> = {
  good: "bg-status-ok",
  wait: "bg-status-caution",
  bad: "bg-status-danger",
  muted: "bg-edge",
};

export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  const p = PILL[tone];
  return (
    <Badge variant={p.variant} className={p.box}>
      <Text className={p.text}>{label}</Text>
    </Badge>
  );
}

/** The hall's first letter on a ball: yellow (the one ball) while the membership runs, grey once it's over. */
function HallBall({ name, live }: { name: string; live: boolean }) {
  return (
    <View aria-hidden className={cn("h-11 w-11 items-center justify-center rounded-full", live ? "bg-ball-1" : "bg-edge")}>
      <View className="h-6 w-6 items-center justify-center rounded-full bg-ball-face">
        <Text className="font-bold text-caption text-ball-ink">{name.trim().charAt(0).toUpperCase() || "R"}</Text>
      </View>
    </View>
  );
}

export type MembershipCardProps = {
  m: MyMembership;
  view: RowView;
  /** A call is running: every button waits. */
  busy: boolean;
  onCancel: (id: string) => void;
  onResume: (id: string) => void;
  onRemove: (id: string) => void;
  /** Opens the member pass (shown only while the membership runs). */
  onPass?: (id: string) => void;
};

export function MembershipCard({ m, view, busy, onCancel, onResume, onRemove, onPass }: MembershipCardProps) {
  const venue = m.venueName || "Venue";
  const pass = view.live && onPass !== undefined;
  const any = pass || view.resume || view.cancel !== null || view.remove;
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-center gap-3">
          <HallBall name={venue} live={view.live} />
          <View className="flex-1 gap-0.5">
            <CardTitle numberOfLines={2}>{venue}</CardTitle>
            <Text variant="muted" className="text-muted-foreground" numberOfLines={1}>
              {view.plan}
            </Text>
          </View>
          <StatusPill tone={view.tone} label={view.label} />
        </View>
      </CardHeader>
      {view.date || view.note ? (
        <CardContent className="gap-3">
          {view.date ? (
            <View className="flex-row gap-3 rounded-control bg-secondary px-3 py-3" accessible accessibilityLabel={view.detail}>
              <View className={cn("w-1 rounded-full", RAIL[view.tone])} />
              <View className="flex-1 gap-0.5">
                <Text className="font-semibold uppercase tracking-wider text-caption text-muted-foreground">{view.date.label}</Text>
                <Text className="font-semibold text-subhead">{view.date.text}</Text>
                {view.date.soon ? <Text className="text-caption text-muted-foreground">{view.date.soon}</Text> : null}
              </View>
            </View>
          ) : null}
          {view.note ? <Text variant="small">{view.note}</Text> : null}
        </CardContent>
      ) : null}
      {any && (
        <CardFooter className="flex-wrap">
          {pass && (
            <Button size="sm" onPress={() => onPass?.(m.id)} accessibilityLabel={`Show my member pass for ${venue}`}>
              <Text>Show member pass</Text>
            </Button>
          )}
          {view.resume && (
            <Button size="sm" variant={pass ? "outline" : "default"} disabled={busy} onPress={() => onResume(m.id)} accessibilityLabel={`Keep my membership at ${venue}`}>
              <Text>Keep my membership</Text>
            </Button>
          )}
          {view.cancel !== null && (
            <Button variant="outline" size="sm" disabled={busy} onPress={() => onCancel(m.id)} accessibilityLabel={`Cancel my membership at ${venue}`}>
              <Text>{view.cancel === "now" ? "End membership" : "Cancel membership"}</Text>
            </Button>
          )}
          {view.remove && (
            <Button variant="ghost" size="sm" disabled={busy} onPress={() => onRemove(m.id)} accessibilityLabel={`Remove ${venue} from my list`}>
              <Text>Remove from my list</Text>
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
