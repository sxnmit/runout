// Where a player cancels a spot from My sign-ups (/me, components/my-signups.tsx):
// on the event's own sign-up page (/join/<id>), which holds this device's private
// code and asks before it cancels. My sign-ups used to say "ask the host". The
// row offers the step only while the sign-up page would: before the tournament
// starts, and while this device's sign-up may still be on a list. The server
// checks again when the cancel is sent (canCancelSignup and the cancel route).

import type { MyState } from "@runout/domain/my-signups";

/** True when the sign-up page can still cancel this spot. Unchecked counts: this device did sign up. */
export function canCancelHere(state: MyState | undefined): boolean {
  if (!state) return true;
  switch (state.kind) {
    case "in":
    case "maybe":
    case "waiting":
    case "listed":
      return state.phase !== "started";
    // Deleted, over, or no longer on a list: nothing to cancel.
    case "gone":
    case "finished":
    case "off":
      return false;
  }
}

export const cancelPath = (eventId: string) => `/join/${encodeURIComponent(eventId)}`;

export const LIST_NOTE =
  "This list lives only on this device. Runout doesn't keep it anywhere else. Removing an event here doesn't cancel your spot. To cancel, tap Cancel my spot and confirm on the event's sign-up page.";
