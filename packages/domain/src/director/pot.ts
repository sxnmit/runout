// The "$N pot" in the director's header and on public screens. Moved here from
// apps/events/lib/pot.ts (DMS5) so the web director and the phone use one rule.
//
// The director's header used to work it out as players x the current entry,
// while Payouts below it counts what each paid player paid plus the current
// entry for each player still owing (#163). After an entry change the two
// disagreed on the same screen ($150 pot over $90 of entries). The director's
// header now shows Payouts' own Entries total, so there is one number (#178).

import { payouts, type PublicTournament, type Tournament } from "../engine.ts";

/** The director's pot: the Entries line on Payouts, from the same `payouts`. */
export const directorPot = (t: Tournament): number => payouts(t).expected;

/**
 * The pot on public screens. What each player paid is private (not in
 * `toPublic`), so it counts every player at the current entry. After an entry
 * change it can differ from the director's figure (a known limitation).
 */
export const publicPot = (t: PublicTournament): number => t.players.length * t.entryFee;
