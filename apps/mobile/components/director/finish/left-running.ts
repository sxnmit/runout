// DMS5 "left running" banner, without React: when it shows, its three buttons, and the
// "Still playing" time kept on this phone (not a change to the event, as on the web). Pure
// and plain .ts so Node tests load it. The rule is @runout/domain/lifecycle leftRunning and
// QUIET_MS; the words are the web's LeftRunningBanner (apps/events/components/event-actions.tsx).
// Storage comes in as DMS1's CopyStore: this file never names a storage (dms1-secrets).
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/finish/left-running.ts".
// DMS5 test-first stub: the Builder fills these in.

import type { Tournament } from "@runout/domain/engine";
import type { CopyStore } from "../../../lib/director/store.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS5: ${name} is not built yet`);
};

export const LEFT_RUNNING_TITLE = "";
export const LEFT_RUNNING_TEXT = "";

/** leftRunning(t, now, since): running, not cancelled, and QUIET_MS without a change since the later of updatedAt and `since`. */
export function showLeftRunning(t: Pick<Tournament, "status" | "cancelled" | "updatedAt">, now: number, since: number | null): boolean {
  void t;
  void now;
  void since;
  return notBuilt("showLeftRunning");
}

/** The banner's three buttons, in the web's order. `href` null: Still playing, which only keeps the time here. */
export type BannerAction = { label: "Finish it" | "End early" | "Still playing"; href: string | null };

export function bannerActions(id: string): BannerAction[] {
  void id;
  return notBuilt("bannerActions");
}

/** As the web's applyAndForget: a change that finishes the event, or reopens it after a cancel, forgets "Still playing". */
export function forgetsStillPlaying(before: Pick<Tournament, "status" | "cancelled">, after: Pick<Tournament, "status" | "cancelled">): boolean {
  void before;
  void after;
  return notBuilt("forgetsStillPlaying");
}

/** The name the "Still playing" time is kept under in the phone's copy store. */
export const stillPlayingName = (id: string): string => {
  void id;
  return notBuilt("stillPlayingName");
};

export type StillPlaying = {
  /** When the director last said Still playing for this event on this phone, or null. A value that isn't a time reads as null. */
  get(id: string): Promise<number | null>;
  say(id: string, at: number): Promise<void>;
  forget(id: string): Promise<void>;
};

export function createStillPlaying(copies: CopyStore): StillPlaying {
  void copies;
  return notBuilt("createStillPlaying");
}
