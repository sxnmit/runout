import { Slot, useLocalSearchParams } from "expo-router";
import { useNoteRecentEvent } from "@/components/home/use-recent-note";

// Wraps the event screen (PH1 owns index.tsx) without drawing anything: it only notes the
// event in this phone's recent list, for Home's Recent events card (PH5).
export default function EventLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  useNoteRecentEvent(typeof id === "string" ? id : null);
  return <Slot />;
}
