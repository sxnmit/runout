// /director/team/<id> opens the Teams tab, as the web team director opens on Teams.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function TeamEventStart() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/director/team/${encodeURIComponent(id)}/teams`} />;
}
