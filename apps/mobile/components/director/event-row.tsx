// One line of "Events I run on this phone": name, date, status, a save-state dot. A tap opens
// the event; Remove asks first, on the row itself (no dialog, so the web build asks too), then
// calls onRemove.
import { saveStateLabel, type SaveState } from "@runout/domain/director/save-state";
import { ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SaveStateDot } from "@/components/director/save-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { DirectorRow } from "@/lib/director/store";

const STATUS_WORDS: Record<string, string> = { setup: "Not started", running: "Running", done: "Finished", cancelled: "Cancelled" };

/** The event's own date as the director typed it ("2026-12-23" reads as "Wed, Dec 23"). */
function dateWords(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date || "No date";
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function EventRow({ row, save, onOpen, onRemove }: { row: DirectorRow; save: SaveState; onOpen: () => void; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  const details = [dateWords(row.date), row.kind === "team" ? "Team event" : STATUS_WORDS[row.status] ?? row.status].join(" · ");
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Pressable
        onPress={onOpen}
        role="button"
        aria-label={`${row.name || "Untitled event"}, ${details}, ${saveStateLabel(save.status)}`}
        className="min-h-16 flex-row items-center gap-3 px-4 py-3 active:bg-accent"
      >
        <View className="flex-1 gap-1">
          <Text variant="h3" numberOfLines={2}>
            {row.name || "Untitled event"}
          </Text>
          <Text variant="muted">{details}</Text>
          <View className="flex-row items-center gap-2">
            <SaveStateDot status={save.status} />
            <Text variant="caption">{saveStateLabel(save.status)}</Text>
          </View>
        </View>
        <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
      </Pressable>
      <View className="border-t border-border px-2 py-1">
        {asking ? (
          <View className="gap-2 px-2 py-2">
            <Text variant="small">Remove from this phone? The event stays online and its director link still works.</Text>
            <View className="flex-row gap-2">
              <Button
                variant="destructive"
                size="sm"
                onPress={() => {
                  setAsking(false);
                  onRemove();
                }}
              >
                <Text>Remove</Text>
              </Button>
              <Button variant="ghost" size="sm" onPress={() => setAsking(false)}>
                <Text>Keep it</Text>
              </Button>
            </View>
          </View>
        ) : (
          <Button variant="ghost" size="sm" className="self-start" onPress={() => setAsking(true)}>
            <Text>Remove from this phone</Text>
          </Button>
        )}
      </View>
    </Card>
  );
}
