// A venue account's only owner and their Runout account (decision 0053,
// migration 0246). A venue account always keeps an owner (0005's
// keep_an_owner), so its only owner can't delete their Runout account until
// the venue has another owner, or the venue account itself is deleted. That
// delete is open only while the venue keeps nothing a delete would lose: no
// memberships (paid or ended), no rated results, no table sessions. Closing a
// venue that keeps those is a decision for Sunny (Waiting page), so it is
// refused with words that say what to do instead.
//
// The words here are the server's and both apps' (web account page, phone
// account screen, both staff pages), so they read the same everywhere.

/** A venue account the person is the only owner of, as the server reads it before a delete. */
export type SoleOwnedVenue = { venueId: string; name: string; removable: boolean };

/** What the account delete waits on: an empty list means nothing does. */
export type DeletionCheck = { halls: SoleOwnedVenue[] };

/** The audit actions 0246 adds. */
export const VENUE_CLOSE_AUDIT_ACTIONS = ["account.deletion_failed", "venue.deleted"] as const;

const list = (names: readonly string[]): string => {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

/** The refusal when the person is the only owner of one or more venue accounts (409 refused). */
export function lastOwnerDeleteMessage(names: readonly string[]): string {
  const halls = names.length === 1 ? `${names[0]}'s only owner` : `the only owner of ${list(names)}`;
  return `You are ${halls}. Make someone else an owner, or delete the venue account, before you delete your account.`;
}

/** The heading over the list on the account page, before the delete button. */
export const DELETE_WAITS_HEADING = "Before you delete your account";

/** One line per venue account on that list: what the person can do there. */
export function soleOwnerAdvice(hall: SoleOwnedVenue): string {
  return hall.removable
    ? `You are ${hall.name}'s only owner. Make someone on its staff an owner (or invite one), or delete the venue account if nobody runs it any more.`
    : `You are ${hall.name}'s only owner. Make someone on its staff an owner, or invite one. It keeps members, results or table records, so it can't be deleted here.`;
}

/** On a venue's staff page, for its only owner: what leaving or deleting their account needs. */
export const ONLY_OWNER =
  "You are this venue's only owner. Before you can leave it or delete your Runout account, make someone else an owner, or delete the venue account below.";

/** The venue account's own delete: what the person types to confirm (its name, any case and spacing at the ends). */
export function isVenueDeleteConfirmation(typed: unknown, venueName: string): boolean {
  return typeof typed === "string" && typed.trim().toLowerCase() === venueName.trim().toLowerCase() && typed.trim() !== "";
}

export const VENUE_DELETE_WORDS = {
  heading: "Delete this venue account",
  body: "This removes the venue account, its staff list, invites, tables, rates and membership plans for good. A hall page linked to it stays, unlinked, and events put at it lose their hall.",
  confirm: (name: string) => `Type the venue's name to confirm: ${name}`,
  button: "Delete venue account",
  done: (name: string) => `${name} is deleted.`,
  mismatch: "Type the venue's name exactly as it shows to confirm.",
  hasRecords:
    "This venue keeps members, results or table records, so it can't be deleted here. Make someone else an owner instead, then you can leave it.",
  notOwner: "Only an owner can delete a venue account.",
  ownersOnly: "Only owners see this.",
} as const;
