import { useLocalSearchParams } from "expo-router";
import { LiveStandings } from "@/components/live-standings";
import { Screen } from "@/components/screen";

// /live/<event id>: an event's live standings. Opens from the web live link too (lib/links.ts).
export default function Live() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Screen>{id ? <LiveStandings key={id} id={id} /> : null}</Screen>;
}
