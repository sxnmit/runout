// Any path the app has no screen for: an old or mistyped link.
import { NotFoundView } from "@/components/links/not-found";

export default function NotFound() {
  return (
    <NotFoundView
      title="We can't find this event"
      body="The link may be old or mistyped. Ask the director for a new one, or scan the QR code at the hall."
    />
  );
}
