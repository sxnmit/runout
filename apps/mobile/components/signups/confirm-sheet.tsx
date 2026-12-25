// The confirm step before a cancel: a sheet from the bottom of the screen that names the event
// and what will happen, with the cancel and a way back. Built on React Native's Modal, so it
// works on iOS, Android and the web build without another package.
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

export type ConfirmSheetProps = {
  open: boolean;
  title: string;
  body: string;
  /** The button that does it, such as "Cancel sign-up". */
  confirm: string;
  /** That button's words while the call runs. Default "Cancelling". */
  busyLabel?: string;
  /** The way back. Default "Keep it". */
  keep?: string;
  /** While the call runs: both buttons wait. */
  busy: boolean;
  /** Why the last try didn't work, if it didn't. */
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function ConfirmSheet({ open, title, body, confirm, busyLabel = "Cancelling", keep = "Keep it", busy, error, onConfirm, onClose }: ConfirmSheetProps) {
  const insets = useSafeAreaInsets();
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
      <View className="flex-1 justify-end">
        <Pressable className="absolute inset-0 bg-background/80" onPress={close} accessibilityLabel="Close" />
        <View
          accessibilityViewIsModal
          className="gap-4 rounded-t-box border border-border bg-card px-4 pt-6"
          style={{ paddingBottom: insets.bottom + 16 }}
        >
          <Text variant="h3">{title}</Text>
          <Text variant="muted">{body}</Text>
          {error && (
            <Text className="text-status-danger text-small" aria-live="polite">
              {error}
            </Text>
          )}
          <Button variant="destructive" disabled={busy} onPress={onConfirm}>
            <Text>{busy ? busyLabel : confirm}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={close}>
            <Text>{keep}</Text>
          </Button>
        </View>
      </View>
    </Modal>
  );
}
