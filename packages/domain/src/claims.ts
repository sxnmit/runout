// Claiming past results (decision 0046). A walk-in typed into an event's player
// list by the director has a player record of their own that belongs to that
// one event and has no phone (0003). Nobody's device holds a private sign-up
// code for it, so the player can't link it the usual way (0033 D-A03). Here
// the director of that event hands it over in person: they make a one-time
// claim code on their Players tab and show it to the player, who types it on
// their account while signed in. The code is the proof, never a name, phone or
// email, and Runout never sends it by email or text.
//
// Only a typed-in walk-in's record can be handed over this way. A sign-up's
// record is found by its phone and may hold sign-ups at other events (their
// phone, email and Fargo ID go with the record into Download my data), which
// one event's director can't vouch for; those link from the private link on the
// phone that signed up. The same rule holds for every sign-up, so the answer
// never says anything about a phone or another event.
//
// These rules are shared by the server and both apps, so the words match.

/** No 0, 1, I or O: nothing that reads as another character on a screen held up across a table. 32 symbols, 5 bits each. */
export const CLAIM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** Symbols in a code: 8 x 5 = 40 random bits. */
export const CLAIM_CODE_LENGTH = 8;
/** Random bytes a code is made from (40 bits exactly). */
export const CLAIM_CODE_BYTES = 5;
/** How long a code works for. One use. A new code for the same player stops the old one. */
export const CLAIM_CODE_MINUTES = 15;

/** The audit log's entries for a claim: ids only, never a name, code or contact detail. */
export const CLAIM_AUDIT_ACTIONS = ["player.claim_code_issued", "player.claimed", "player.link_removed"] as const;

/** Makes a code from CLAIM_CODE_BYTES random bytes (the caller's secure source). Throws on any other length. */
export function claimCodeFromBytes(bytes: Uint8Array): string {
  if (bytes.length !== CLAIM_CODE_BYTES) throw new Error(`a claim code needs exactly ${CLAIM_CODE_BYTES} random bytes`);
  // Most significant bits first, 5 at a time. The buffer never holds more than 12 bits.
  let buffer = 0;
  let held = 0;
  let code = "";
  for (const b of bytes) {
    buffer = (buffer << 8) | b;
    held += 8;
    while (held >= 5) {
      held -= 5;
      code += CLAIM_CODE_ALPHABET[(buffer >> held) & 31];
    }
    buffer &= (1 << held) - 1;
  }
  return code;
}

/**
 * What a player typed, as the code it stands for, or null when it can't be one.
 * Case, spaces and dashes don't matter. Anything else (a 0 or an O, a wrong
 * length) is not a code, and the server answers it the same as a wrong one.
 */
export function normalizeClaimCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const code = raw.replace(/[\s-]/g, "").toUpperCase();
  if (code.length !== CLAIM_CODE_LENGTH) return null;
  for (const ch of code) if (!CLAIM_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** A code as shown on the director's screen: two groups of four, easy to read out. */
export const formatClaimCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** The text the server hashes (sha256) to store and find a code: never the code itself in the database. */
export const claimCodeHashInput = (code: string) => `runout-claim-v1:${code}`;

/** A player on the director's list can be handed over with a code only when it was typed in, not added from a sign-up. */
export const isClaimableEntry = (player: { registrationId?: string | null }) => !player.registrationId;

// Words, the same on the web and the phone.

/** The player's side, on their account. */
export const CLAIM_INTRO =
  "Played as a walk-in? Ask that event's director for a claim code. They show it to you in person, and it works once, for 15 minutes.";
export const CLAIM_WRONG = `That code doesn't work. Codes work once, for ${CLAIM_CODE_MINUTES} minutes. Ask the director for a new one.`;
export const CLAIM_TAKEN = "That player is already linked to another account. Ask the event's director to remove that link, then ask for a new code.";
export const claimLinked = (name: string) => `Linked. ${name}'s results and rating are on your account now.`;
export const claimAlready = (name: string) => `${name} is already linked to your account.`;

/** The director's side, on the Players tab. */
export const CLAIM_CODE_HOW = `Show this to the player in person. It works once, for ${CLAIM_CODE_MINUTES} minutes. Don't text or email it.`;
export const CLAIM_SIGNED_UP =
  "This player signed up with a phone. They link their results from the private link on the phone they signed up with.";
export const CLAIM_NOT_SAVED = "This player isn't saved to Runout yet. Wait a moment and try again.";
export const CLAIM_LINK_REMOVED = "Done. No account is linked to this player now.";
export const CLAIM_REMOVE_CONFIRM =
  "Remove the account link from this player? Their results stay in the event. Whoever claimed them loses them from their account.";

/** The admin's side, on an audit entry. */
export const ADMIN_LINK_REMOVED = "Removed. That player record is no longer linked to that account.";
export const ADMIN_LINK_GONE = "That link is already gone.";
