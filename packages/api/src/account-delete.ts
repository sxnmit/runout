// What the account delete card shows before its button (decision 0053),
// shared by the web account page and the phone account screen so both read
// the same: the venue accounts the person is the only owner of, with the way
// through for each, and whether the delete button may be pressed. The server
// refuses the delete anyway while any is listed; this is so the person sees
// why before they type the confirmation.

import { DELETE_WAITS_HEADING, soleOwnerAdvice } from "@runout/domain/venue-close";
import type { AccountCall } from "./account-client.ts";
import type { DeletionCheckReply } from "./account-contract.ts";

export type DeleteWaitsHall = { venueId: string; name: string; advice: string; removable: boolean };

export type DeleteGate =
  /** The check hasn't answered yet: the button waits. */
  | { kind: "checking" }
  /** Nothing stops the delete. */
  | { kind: "clear" }
  /** The person is the only owner of these venue accounts: the button stays off. */
  | { kind: "waits"; heading: string; halls: DeleteWaitsHall[] }
  /** The check failed (offline, an old server): the button works and the server has the last word. */
  | { kind: "unknown"; message: string };

export const CHECK_FAILED = "Couldn't check your venues just now. If you are a venue's only owner, the delete will say so.";

/** The card's state from the check's answer, or "checking" while there is none. */
export function deleteGate(answer: AccountCall<DeletionCheckReply> | null): DeleteGate {
  if (answer === null) return { kind: "checking" };
  if (!answer.ok) return { kind: "unknown", message: CHECK_FAILED };
  const halls = answer.data.halls.map((h) => ({ venueId: h.venueId, name: h.name, removable: h.removable, advice: soleOwnerAdvice(h) }));
  return halls.length ? { kind: "waits", heading: DELETE_WAITS_HEADING, halls } : { kind: "clear" };
}

/** Whether the delete button may be pressed (with the typed confirmation too). */
export const mayDelete = (gate: DeleteGate): boolean => gate.kind === "clear" || gate.kind === "unknown";

/**
 * After a refused delete (422 refused), check again: another owner may have
 * left meanwhile, or the person handed a venue on in another tab.
 */
export const recheckAfter = (answer: AccountCall<unknown>): boolean => !answer.ok && answer.code === "refused";
