// One sign-up on the Sign-ups tab: name, the contact line (only the director sees it, only on this
// tab), place in line, Moved up and In the player list. A tap opens its actions (actions.tsx).
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { contactLine, type SignupRow as Row } from "@/lib/director/signups";
import { cn } from "@/lib/utils";

const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

export function SignupRow({ row, onOpen }: { row: Row; onOpen: (registrationId: string) => void }) {
  const r = row.registration;
  const tags = [
    row.place != null ? `#${row.place} in line` : null,
    row.movedUp ? "Moved up" : null,
    row.inPlayers ? (r.status === "withdrawn" ? "Still in the player list" : "In the player list") : null,
    r.status === "withdrawn" && r.cancelledAt != null ? `Cancelled ${when(r.cancelledAt)}` : null,
  ].filter((x): x is string => x != null);
  const canAct = row.actions.length > 0;
  return (
    <Pressable
      role="button"
      accessibilityRole="button"
      aria-label={canAct ? `${r.name}: actions` : r.name}
      disabled={!canAct}
      onPress={() => onOpen(r.id)}
      className={cn("min-h-11 gap-1 border-b border-border px-1 py-3", canAct && "active:bg-accent")}
    >
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="shrink font-semibold">{r.name}</Text>
        {tags.map((tag) => (
          <View key={tag} className={cn("rounded-full border px-2 py-0.5", tag === "Moved up" ? "border-status-ok" : "border-border", tag === "Still in the player list" && "border-status-caution")}>
            <Text variant="caption">{tag}</Text>
          </View>
        ))}
      </View>
      <Text variant="muted">{contactLine(r)}</Text>
    </Pressable>
  );
}
