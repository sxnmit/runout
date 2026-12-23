import { Redirect, useLocalSearchParams } from "expo-router";
import { openPath } from "@/lib/links";

// /join/<event id>: where the sign-up QR code points. In the app it opens the event screen,
// through /open/<id> (lib/links.ts), which checks the event first.
export default function Join() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={openPath({ eventId: id ?? "", from: "join" }) as never} />;
}
