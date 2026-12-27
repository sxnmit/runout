// Merging duplicate player records (decision 0052): the words an admin reads,
// shared by the server and the web admin screen so they match. The rules
// themselves are migration 0245's: which record is kept, what moves, what
// stops a merge. Nothing here holds or shows a phone, an email or a rating.

export type MergeClash =
  | { kind: "same-event"; eventId: string; name: string; date: string }
  | { kind: "played-each-other"; count: number }
  | { kind: "two-accounts" }
  | { kind: "same-season"; league: string; season: string };

export type DuplicateReason = "same-account" | "same-email" | "same-name";

/** The audit log's entry for a merge: ids only. */
export const MERGE_AUDIT_ACTION = "player.merged";

export const DUPLICATE_REASONS: Record<DuplicateReason, string> = {
  "same-account": "Linked to the same account",
  "same-email": "Same email on a sign-up (not shown)",
  "same-name": "Same name",
};

const eventWords = (name: string, date: string) => (name ? `${name}${date ? ` (${date})` : ""}` : "an event");

/** One clash in a sentence: why these two can't be one person's records as they stand. */
export function clashWords(c: MergeClash): string {
  switch (c.kind) {
    case "same-event":
      return `Both are on the list for ${eventWords(c.name, c.date)}. One person can't be in an event twice: ask that event's director to remove the wrong entry first.`;
    case "played-each-other":
      return `They played each other in ${c.count === 1 ? "a rated match" : `${c.count} rated matches`}, so they're two people.`;
    case "two-accounts":
      return "Each is linked to a different account. Remove the wrong link first (Audit log, Remove link).";
    case "same-season":
      return `Both are on a team in ${c.league}, ${c.season}. One person plays on one team a season: take the wrong one off its team first.`;
  }
}

export const MERGE_WORDS = {
  same: "Pick two different records.",
  notFound: "One of those player records doesn't exist any more. Look them up again.",
  mergedAway: "One of those records was already merged into another one. Look them up again.",
  changed: "Something changed since you looked (a new sign-up or result). Look at the preview again before you merge.",
  clash: "These records can't be merged as they stand.",
  already: "These two were already merged. Nothing else changed.",
  tooShort: "Type at least 2 letters of a name, or paste a player's rankings link or id.",
  /** Shown when rated matches move: ratings are worked out from the matches on every read. */
  ratingAgain: "The kept record's rating and seed are worked out again from both records' rated matches, so its opponents' ratings can move a little too.",
} as const;

/** What happens to the account link, in a sentence. */
export function accountLinkWords(link: "moves" | "same-account" | "none" | "clash", account: string | null): string {
  switch (link) {
    case "moves":
      return `The link to ${account ?? "an account"} moves to the kept record. That account will see the kept record's sign-ups and results, including in Download my data.`;
    case "same-account":
      return "Both are linked to the same account: it keeps one link.";
    case "none":
      return "Neither is linked to an account.";
    case "clash":
      return "Each is linked to a different account.";
  }
}

/** The plain list of what a merge moves, from the preview's counts (only the ones above zero). */
export function moveLines(m: { signups: number; matches: number; ratedMatches: number; leagueTeams: number; appeals: number }): string[] {
  const n = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);
  const lines: string[] = [];
  if (m.signups) lines.push(n(m.signups, "event sign-up", "event sign-ups"));
  if (m.matches) lines.push(n(m.matches, "event match result", "event match results"));
  if (m.ratedMatches) lines.push(n(m.ratedMatches, "rated match (rating history)", "rated matches (rating history)"));
  if (m.leagueTeams) lines.push(n(m.leagueTeams, "league team spot", "league team spots"));
  if (m.appeals) lines.push(n(m.appeals, "rating appeal", "rating appeals"));
  return lines;
}
