// The save-state chip every director screen shows: Saved / Saving / Saved offline / Not saved
// (saveStateLabel from @runout/domain/director/save-state), with state.message under it when
// set. Announced politely, so a screen reader hears a refusal without the director looking.
import { saveStateLabel, type SaveState, type SaveStatus } from "@runout/domain/director/save-state";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const DOT: Record<SaveStatus, string> = {
  saved: "bg-status-ok",
  // A conflict leaves the phone on the server's copy: saved, with the line saying the change was not.
  stale: "bg-status-caution",
  saving: "bg-status-live",
  offline: "bg-status-caution",
  refused: "bg-status-danger",
  deleted: "bg-status-danger",
};

/** The coloured dot for a status, with no words (the label sits beside it). */
export function SaveStateDot({ status }: { status: SaveStatus }) {
  return <View className={cn("size-2.5 rounded-full", DOT[status])} aria-hidden />;
}

export function SaveStateChip({ state }: { state: SaveState }) {
  return (
    <View className="shrink gap-1" role="status" aria-live="polite" accessibilityLiveRegion="polite">
      <View className="flex-row items-center gap-2 self-start rounded-full border border-border bg-card px-3 py-1.5">
        <SaveStateDot status={state.status} />
        <Text className="text-small font-semibold">{saveStateLabel(state.status)}</Text>
      </View>
      {state.message ? (
        <Text variant="muted" className={cn(state.status === "refused" || state.status === "deleted" ? "text-destructive" : "")}>
          {state.message}
        </Text>
      ) : null}
    </View>
  );
}
