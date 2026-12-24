// Where an event posted on a hall's page (/venues/[id]) sends a player (#346).
// Never the director view (/t/<id>): a player has no director copy, so that
// page dead-ends. Sign-ups go to the sign-up page; a running or finished
// event goes to the live view. Until the event's state is read (or when the
// read fails) the sign-up page is the safe default: it shows the waiting
// list when full, and says when an event has started or finished, with a
// link to the live view.

import type { PublicStatus } from "@runout/domain/my-signups";

export type VenueEventLink = { href: string; tag: string | null };

export function venueEventLink(eventId: string, status: PublicStatus): VenueEventLink | null {
  // The host deleted the event: no page to send anyone to.
  if (status === "missing") return null;
  const id = encodeURIComponent(eventId);
  if (status === "running") return { href: `/live/${id}`, tag: "Live now" };
  if (status === "done") return { href: `/live/${id}`, tag: "Finished" };
  return { href: `/join/${id}`, tag: null };
}
