// The line under a sign-up answer that left no private code on this phone, in
// one place so a test can check it for each kind of database.
//
// "listed" (this phone number is already on the list) never carries a code:
// whoever typed the number may not be its owner. It only says whether sign-ups
// here get private links (privateLinks, from sign_up or the server's route
// with 0018). With links, a sign-up made on another phone came with one. Without
// them (a database before 0011/0018, or an older server that does not say),
// no link was ever given, so the player is sent to the host instead.

/** No link to cancel with: the host takes a spot off. */
export const ASK_HOST = "Can't make it? Ask the host to take you off the list.";

/** Sign-ups here get private links, so one made on another phone has its own. */
export const OTHER_PHONE_LINK = "Signed up on another phone? Open the private link from that sign-up to see or cancel it.";

type Reply = { status: "confirmed" | "waitlisted" | "listed"; privateLinks?: boolean };

/** What to say under an answer that came without a private code for this phone. */
export function noCodeHint(reply: Reply): string {
  return reply.status === "listed" && reply.privateLinks === true ? OTHER_PHONE_LINK : ASK_HOST;
}
