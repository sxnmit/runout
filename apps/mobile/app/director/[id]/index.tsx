import { Redirect, useLocalSearchParams } from "expo-router";

// /director/<event id> opens the first tab.
export default function DirectorEventStart() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/director/${encodeURIComponent(id ?? "")}/players`} />;
}
