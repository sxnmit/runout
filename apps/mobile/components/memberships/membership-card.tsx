// One membership in Me > My memberships: the venue, the plan, where it stands (renews, ends,
// ended) and what can be done. No state of its own: each button hands the row's id to the
// screen, which opens the confirm sheet (cancel, remove) or sends the resume.
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { MyMembership, RowView, Tone } from "@/lib/memberships";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, string> = {
  good: "text-status-ok",
  wait: "text-status-caution",
  muted: "text-muted-foreground",
  bad: "text-status-danger",
};

export type MembershipCardProps = {
  m: MyMembership;
  view: RowView;
  /** A call is running: every button waits. */
  busy: boolean;
  onCancel: (id: string) => void;
  onResume: (id: string) => void;
  onRemove: (id: string) => void;
};

export function MembershipCard({ m, view, busy, onCancel, onResume, onRemove }: MembershipCardProps) {
  const venue = m.venueName || "Venue";
  const any = view.resume || view.cancel !== null || view.remove;
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-start justify-between gap-3">
          <CardTitle className="flex-1">{venue}</CardTitle>
          <Text className={cn("font-semibold text-small", TONE[view.tone])}>{view.label}</Text>
        </View>
      </CardHeader>
      <CardContent>
        <Text variant="small">{view.detail}</Text>
      </CardContent>
      {any && (
        <CardFooter className="flex-wrap">
          {view.resume && (
            <Button size="sm" disabled={busy} onPress={() => onResume(m.id)} accessibilityLabel={`Keep my membership at ${venue}`}>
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
