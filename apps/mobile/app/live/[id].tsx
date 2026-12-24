import { Redirect, useLocalSearchParams } from "expo-router";
import { openPath } from "@/lib/links";

// /live/<event id>: the web live link. In the app it opens the event screen's live view,
// through /open/<id> (lib/links.ts), which checks the event first.
export default function Live() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={openPath({ eventId: id ?? "", from: "live" }) as never} />;
}
