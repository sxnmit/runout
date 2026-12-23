// The "$N pot" in the director's header and on public screens. Moved here from
// apps/events/lib/pot.ts (DMS5) so the web director and the phone use one rule:
// the director's pot is Payouts' own Entries total (payouts().expected, #178), and
// the public pot counts every player at the current entry, since what each paid is private.
// Contract: apps/mobile/tests/dms5-contract.md, "packages/domain/src/director/pot.ts".
// DMS5 test-first stub: the Builder moves the web's two functions here, unchanged.

import type { PublicTournament, Tournament } from "../engine.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS5: ${name} is not built yet`);
};

/** The director's pot: the Entries line on Payouts, from the same `payouts`. */
export const directorPot = (t: Tournament): number => {
  void t;
  return notBuilt("directorPot");
};

/**
 * The pot on public screens. What each player paid is private (not in
 * `toPublic`), so it counts every player at the current entry.
 */
export const publicPot = (t: PublicTournament): number => {
  void t;
  return notBuilt("publicPot");
};
