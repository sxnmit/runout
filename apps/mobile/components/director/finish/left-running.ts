// DMS5 "left running" banner, without React: when it shows, its three buttons, and the
// "Still playing" time kept on this phone (not a change to the event, as on the web). Pure
// and plain .ts so Node tests load it. The rule is @runout/domain/lifecycle leftRunning and
// QUIET_MS; the words are the web's LeftRunningBanner (apps/events/components/event-actions.tsx).
// Storage comes in as DMS1's CopyStore: this file never names a storage (dms1-secrets).
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/finish/left-running.ts".

import type { Tournament } from "@runout/domain/engine";
import { leftRunning } from "@runout/domain/lifecycle";
import type { CopyStore } from "../../../lib/director/store.ts";

export const LEFT_RUNNING_TITLE = "Did this tournament finish?";
export const LEFT_RUNNING_TEXT = "Nothing has changed for 12 hours. If play is over, finish it so players see the result and the live page stops saying Live.";

/** leftRunning(t, now, since): running, not cancelled, and QUIET_MS without a change since the later of updatedAt and `since`. */
export function showLeftRunning(t: Pick<Tournament, "status" | "cancelled" | "updatedAt">, now: number, since: number | null): boolean {
  return leftRunning(t, now, since);
}

/** The banner's three buttons, in the web's order. `href` null: Still playing, which only keeps the time here. */
export type BannerAction = { label: "Finish it" | "End early" | "Still playing"; href: string | null };

export function bannerActions(id: string): BannerAction[] {
  const base = `/director/${encodeURIComponent(id)}`;
  return [
    { label: "Finish it", href: `${base}/finish` },
    // DMS6's end-early question on the manage screen.
    { label: "End early", href: `${base}/manage?ask=end` },
    { label: "Still playing", href: null },
  ];
}

/** As the web's applyAndForget: a change that finishes the event, or reopens it after a cancel, forgets "Still playing". */
export function forgetsStillPlaying(before: Pick<Tournament, "status" | "cancelled">, after: Pick<Tournament, "status" | "cancelled">): boolean {
  return (after.status === "done" && before.status !== "done") || (before.cancelled != null && after.cancelled == null);
}

/** The name the "Still playing" time is kept under in the phone's copy store (no colons: they are file names on a phone). */
export const stillPlayingName = (id: string): string => `runout_still-playing.${id}`;

export type StillPlaying = {
  /** When the director last said Still playing for this event on this phone, or null. A value that isn't a time reads as null. */
  get(id: string): Promise<number | null>;
  say(id: string, at: number): Promise<void>;
  forget(id: string): Promise<void>;
};

export function createStillPlaying(copies: CopyStore): StillPlaying {
  return {
    async get(id) {
      const raw = await copies.getItem(stillPlayingName(id));
      // As the web: Number(raw) || null, so "", "0", "abc" and "NaN" read as no time.
      return raw ? Number(raw) || null : null;
    },
    async say(id, at) {
      await copies.setItem(stillPlayingName(id), String(at));
    },
    async forget(id) {
      await copies.removeItem(stillPlayingName(id));
    },
  };
}
