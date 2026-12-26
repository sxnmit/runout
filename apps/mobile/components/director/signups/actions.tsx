// The bottom sheet for one sign-up, found by registration.id in the newest view, so it always
// acts on the person it was opened for even while the list moves under it. Add to event and
// Remove from players change the event only through DMS1's apply (its save queue, offline
// included); Move up, Remove and Restore are the server's status changes. Edit details opens the
// correction form in the sheet (name, phone, email), sent by the tab's corrector.
import { CORRECTION_WORDS, signupDraft, type Correction, type Corrector } from "@runout/domain/director/correction";
import { removePlayer, type Tournament } from "@runout/domain/engine";
import { addRegistrations, type RegistrationStatus, type SignupDetails } from "@runout/domain/signup";
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SignupEditForm } from "@/components/director/signups/correction-forms";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { ApplyResult } from "@/lib/director/event-core";
import { moveUpQuestion, type ChangeResult, type SignupAction, type SignupRow } from "@/lib/director/signups";

const LABEL: Record<SignupAction, string> = {
  add: "Add to event",
  confirm: "Move up",
  restore: "Restore",
  remove: "Remove",
  "remove-from-players": "Remove from players",
};

const STATUS: Partial<Record<SignupAction, RegistrationStatus>> = { confirm: "confirmed", restore: "waitlisted", remove: "withdrawn" };

/** The sheet's button that opens the correction form. */
export const EDIT_DETAILS = `${CORRECTION_WORDS.edit} details`;

export function SignupActions({
  row,
  spotsLeft,
  moving,
  apply,
  move,
  onDone,
  onClose,
  correction,
  corrector,
  onSaveCorrection,
}: {
  /** The row as the newest view shows it, or null when it is no longer listed. */
  row: SignupRow | null;
  /** The view's spots left (null: no limit), so Move up can ask first when none is left. */
  spotsLeft: number | null;
  moving: boolean;
  apply: (fn: (t: Tournament) => Tournament) => Promise<ApplyResult>;
  move: (registrationId: string, status: RegistrationStatus) => Promise<ChangeResult>;
  onDone: (message: string | null) => void;
  onClose: () => void;
  /** The tab's open correction form (any row's), its corrector, and its Save. */
  correction: Correction<SignupDetails> | null;
  corrector: Corrector<SignupDetails>;
  onSaveCorrection: () => void;
}) {
  const insets = useSafeAreaInsets();
  // Move up with no spot left asks first, in the sheet (QA F10): the id of the sign-up asked about.
  const [asking, setAsking] = useState<string | null>(null);
  const question = row && asking === row.registration.id ? moveUpQuestion(row.registration.name, spotsLeft) : null;
  const editing = row && correction?.id === row.registration.id ? correction : null;
  const close = () => {
    setAsking(null);
    // A form still on its way stays open until its answer comes (the corrector ignores the cancel).
    corrector.cancel();
    onClose();
  };
  const act = async (action: SignupAction, sure = false) => {
    if (!row) return;
    const registration = row.registration;
    if (action === "confirm" && !sure && moveUpQuestion(registration.name, spotsLeft)) return setAsking(registration.id);
    close();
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
    <Modal visible={row != null} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-background/80" onPress={close} aria-label="Close" accessibilityRole="button" />
      <View className="gap-3 rounded-t-box border-t border-border bg-card px-4 pt-4" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
        {row ? (
          <>
            <Text variant="h2" numberOfLines={2}>
              {row.registration.name}
            </Text>
            {editing ? (
              <SignupEditForm name={row.registration.name} state={editing} corrector={corrector} inPlayers={row.inPlayers} onSave={onSaveCorrection} />
            ) : null}
            {!editing && question ? (
              <View className="gap-3" role="alert">
                <Text className="font-semibold">{question}</Text>
                <Button accessibilityRole="button" disabled={moving} onPress={() => void act("confirm", true)}>
                  <Text>Move up anyway</Text>
                </Button>
                <Button variant="outline" accessibilityRole="button" onPress={() => setAsking(null)}>
                  <Text>Back</Text>
                </Button>
              </View>
            ) : null}
            {editing || question ? null : row.actions.map((action) => (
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
            {editing || question ? null : (
              <Button variant="outline" accessibilityRole="button" onPress={() => corrector.open(row.registration.id, signupDraft(row.registration))}>
                <Text>{EDIT_DETAILS}</Text>
              </Button>
            )}
          </>
        ) : null}
        <Button variant="ghost" accessibilityRole="button" onPress={close}>
          <Text>Close</Text>
        </Button>
      </View>
    </Modal>
  );
}
