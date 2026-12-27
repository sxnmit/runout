// Asking a player whether to be listed on public rankings (audit Dec 27, item 3), at the moments
// they'd decide: once their account has a player record (finishing the account and linking a
// sign-up, or claiming past results) and when they see a finished event's results. Rankings stay
// opt-in (0141, Law 25): nothing is ticked or chosen for them, the default stays hidden, and the
// answer is recorded exactly as the switch on My rankings records it (PATCH /api/v1/rankings/me,
// which sets every record linked to the account). A No is sent too, so it is kept the same way.
//
// The ask shows only when it can be recorded: signed in, a linked record, and hidden now. Once this
// account answers it on this device, it doesn't come back; My rankings keeps the switch for any
// change later. Shared by the web and the phone. Pure: the calls and the device's store are passed in.

/** The words every screen uses. */
export const LISTING_ASK = {
  title: "Show you on public rankings?",
  body: "Hall leaderboards list only players who say yes. If you do, anyone can see your name, rating and results. Your rating counts either way.",
  yes: "Yes, list me",
  no: "No, keep me off",
  saidYes: "You're on public rankings.",
  saidNo: "You're staying off public rankings.",
  change: "You can change this any time on My rankings.",
} as const;

/** Where the ask is shown, for the words above it. */
export type ListingMoment = "records" | "results";

/** One line above the question, for the moment it's asked. */
export function listingLead(moment: ListingMoment): string {
  return moment === "results" ? "Your results from events like this one count toward your rating." : "Your results now follow your account.";
}

/** What this device remembers: that this account answered, never what it said (the server keeps that). */
export type AskedStore = {
  has(userId: string): Promise<boolean>;
  mark(userId: string): Promise<void>;
};

/**
 * The key one account's answer is remembered under. Letters, digits, "." and "-" only, which every
 * store takes (the phone's secure store refuses ":" and "/").
 */
export const askedKey = (userId: string) => `runout.listing-asked.${userId.replace(/[^0-9a-zA-Z-]/g, "")}`;

/** An AskedStore over a plain key-value store (the browser's localStorage, the phone's secure store). */
export function askedStoreOver(kv: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> }): AskedStore {
  return {
    async has(userId) {
      try {
        return (await kv.get(askedKey(userId))) === "1";
      } catch {
        // Can't read the mark: ask again rather than never (asking twice is harmless, a No is no change).
        return false;
      }
    },
    async mark(userId) {
      try {
        await kv.set(askedKey(userId), "1");
      } catch {
        // Not kept: the ask may come back once. The answer itself is already on the server.
      }
    },
  };
}

export type ListingDeps = {
  /** The record's profile as the signed-in player sees it (GET /rankings/players/:id). */
  readProfile(playerId: string): Promise<{ ok: true; public: boolean; mine: boolean } | { ok: false }>;
  /** PATCH /rankings/me with the signed-in token. */
  setPublic(isPublic: boolean): Promise<{ ok: true } | { ok: false; message: string }>;
  asked: AskedStore;
};

/** Who is asking: the signed-in account and its first linked record. Null fields: not signed in, or no record. */
export type ListingWho = { userId: string | null; playerId: string | null };

/**
 * Whether to show the ask. Only when it can be recorded and means something: signed in, a linked
 * record that is this account's, hidden now, and not answered on this device. Any failed read is
 * "skip": the ask never shows on a guess.
 */
export async function shouldAskListing(who: ListingWho, deps: Pick<ListingDeps, "readProfile" | "asked">): Promise<boolean> {
  if (!who.userId || !who.playerId) return false;
  if (await deps.asked.has(who.userId)) return false;
  const p = await deps.readProfile(who.playerId);
  return p.ok && p.mine && !p.public;
}

export type ListingAnswer = { ok: true; line: string } | { ok: false; message: string };

/**
 * Records the answer the way My rankings does, then remembers on this device that this account
 * answered. A refused or failed send remembers nothing, so the ask stays and can be tried again.
 */
export async function answerListing(userId: string, isPublic: boolean, deps: Pick<ListingDeps, "setPublic" | "asked">): Promise<ListingAnswer> {
  const sent = await deps.setPublic(isPublic);
  if (!sent.ok) return { ok: false, message: sent.message };
  await deps.asked.mark(userId);
  return { ok: true, line: `${isPublic ? LISTING_ASK.saidYes : LISTING_ASK.saidNo} ${LISTING_ASK.change}` };
}
