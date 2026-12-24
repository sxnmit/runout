// Share an event (DMS2): its sign-up, live, board and director links through the phone's share
// sheet, and QR codes for the sign-up page and the live view. Opens under the event shell, so the
// save-state chip above says whether the event is online yet; until it is, this screen says the
// links work once it saves.
import type { Tournament } from "@runout/domain/engine";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { eventLinks, isOnline, NOT_ONLINE_YET } from "@/components/director/share/links";
import { ShareLinks } from "@/components/director/share/share-panel";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";

export default function ShareEvent() {
  const event = useOpenDirectorEvent<Tournament>();
  const saved = event.saved;
  if (!saved) return null;
  const links = eventLinks(saved.t.id, saved.key);
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h2">Share this event</Text>
        <Text variant="muted">Send players the sign-up page and the live view, and put the board on the venue&apos;s TV.</Text>
      </View>
      {isOnline(saved) ? null : (
        <Text role="status" aria-live="polite" className="text-small font-semibold">
          {NOT_ONLINE_YET}
        </Text>
      )}
      <ShareLinks links={links} eventName={saved.t.name} />
    </Screen>
  );
}
