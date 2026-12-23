// The bottom sheet for one sign-up, found by registration.id in the newest view, so it always
// acts on the person it was opened for even while the list moves under it. Add to event and
// Remove from players change the event only through DMS1's apply (its save queue, offline
// included); Move up, Remove and Restore are the server's status changes.
import { removePlayer, type Tournament } from "@runout/domain/engine";
import { addRegistrations, type RegistrationStatus } from "@runout/domain/signup";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { ApplyResult } from "@/lib/director/event-core";
import type { ChangeResult, SignupAction, SignupRow } from "@/lib/director/signups";

const LABEL: Record<SignupAction, string> = {
  add: "Add to event",
  confirm: "Move up",
  restore: "Restore",
  remove: "Remove",
  "remove-from-players": "Remove from players",
};

const STATUS: Partial<Record<SignupAction, RegistrationStatus>> = { confirm: "confirmed", restore: "waitlisted", remove: "withdrawn" };

export function SignupActions({
  row,
  moving,
  apply,
  move,
  onDone,
  onClose,
}: {
  /** The row as the newest view shows it, or null when it is no longer listed. */
  row: SignupRow | null;
  moving: boolean;
  apply: (fn: (t: Tournament) => Tournament) => Promise<ApplyResult>;
  move: (registrationId: string, status: RegistrationStatus) => Promise<ChangeResult>;
  onDone: (message: string | null) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const act = async (action: SignupAction) => {
    if (!row) return;
    const registration = row.registration;
    onClose();
    if (action === "add") {
      const r = await apply((t) => addRegistrations(t, [registration]));
      return onDone(r.ok ? `${registration.name} added to the event` : r.message);
    }
    if (action === "remove-from-players") {
      const playerId = row.playerId;
      if (!playerId) return onDone(null);
      const r = await apply((t) => removePlayer(t, playerId));
      return onDone(r.ok ? `${registration.name} removed from the player list` : r.message);
    }
    const status = STATUS[action];
    if (!status) return onDone(null);
    const r = await move(registration.id, status);
    onDone(r.ok ? null : r.message);
  };

  return (
    <Modal visible={row != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-background/80" onPress={onClose} aria-label="Close" accessibilityRole="button" />
      <View className="gap-3 rounded-t-box border-t border-border bg-card px-4 pt-4" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
        {row ? (
          <>
            <Text variant="h2" numberOfLines={2}>
              {row.registration.name}
            </Text>
            {row.actions.length === 0 ? <Text variant="muted">Nothing to change for this sign-up.</Text> : null}
            {row.actions.map((action) => (
              <Button
                key={action}
                accessibilityRole="button"
                variant={action === "remove" || action === "remove-from-players" ? "destructive" : action === "add" || action === "confirm" ? "default" : "outline"}
                disabled={STATUS[action] != null && moving}
                onPress={() => void act(action)}
              >
                <Text>{LABEL[action]}</Text>
              </Button>
            ))}
          </>
        ) : null}
        <Button variant="ghost" accessibilityRole="button" onPress={onClose}>
          <Text>Close</Text>
        </Button>
      </View>
    </Modal>
  );
}
