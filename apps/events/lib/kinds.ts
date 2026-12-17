// How each kind of event is published and brought up to date. The director
// screens (useSavedEvent) and the launch flush (flush.ts) read the same
// settings from here, so an event is sent the same way whichever sends it.

import { toPublic as toPublicTournament, upgrade as upgradeTournament, type Tournament } from "@runout/domain/engine";
import { toPublic as toPublicTeamEvent, type TeamEvent } from "@runout/domain/teams";
import type { Stored } from "./store.ts";

export type KindOptions<T extends Stored> = {
  /** Expected kind. Lives tournaments have no `kind` field, so they are "lives". */
  kind: "lives" | "team";
  /** Route segment for the director link, e.g. "t" or "team". */
  route: string;
  /** What anyone with the public link may see. The full copy is stored privately beside it. */
  publish: (t: T) => Stored;
  /** Brings a copy saved by an older version up to date. Returns the same object if nothing changed. */
  upgrade?: (t: T) => T;
  /**
   * For kinds that used to publish their whole state: turns an old public copy
   * into a director copy, or returns null if the public copy is not enough.
   */
  fromLegacyPublic?: (publicCopy: Stored) => T | null;
};

export const kindOf = (t: Stored) => (t.kind === "team" ? "team" : "lives");

export const LIVES: KindOptions<Tournament> = {
  kind: "lives",
  route: "t",
  // The seed stays behind the director key. Everything else is public.
  publish: toPublicTournament,
  upgrade: upgradeTournament,
  // Before seeds, a lives tournament was published whole. Such a copy can still
  // become a director copy. A current public copy cannot: it has no seed.
  fromLegacyPublic: (copy) => {
    const raw = copy as Tournament;
    return raw.v === 3 ? null : upgradeTournament(raw);
  },
};

export const TEAM: KindOptions<TeamEvent> = {
  kind: "team",
  route: "team",
  // The public gets the stripped copy. The full copy is stored behind the director key.
  publish: toPublicTeamEvent,
};

/** The settings for whatever kind `t` is. */
export const optionsFor = (t: Stored): KindOptions<Stored> =>
  (kindOf(t) === "team" ? TEAM : LIVES) as unknown as KindOptions<Stored>;
