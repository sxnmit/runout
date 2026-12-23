// DMS3 stub (apps/mobile/tests/dms3-contract.md, "lib/director/signups.ts"). The Sign-ups tab
// without React: how the list is shown (sections, line order, row actions, moved-up marks,
// rows that keep their place between polls), the spots field, the poll and the director's
// changes. Plain .ts with no React Native import, so Node runs it.
//
// Players' phones, emails and Fargo IDs are personal data. They are shown only on this tab,
// to the director, and kept only in memory: never written to the phone's storage, never in
// a log, a message, an address or Sentry.

import type { SignupAdminReply } from "@runout/api/contract";
import type { Tournament } from "@runout/domain/engine";
import type { Typed } from "@runout/domain/money";
import type { Registration, RegistrationStatus } from "@runout/domain/signup";
import type { SignupServer } from "./signup-server.ts";

/** How often an open Sign-ups tab reads the list: the web's POLL_MS (apps/events/lib/use-registrations.ts). No faster without a server check. */
export const SIGNUPS_POLL_MS = 6000;

export const LOADING = "Loading sign-ups";
/** A read got no answer: the last list stays on screen under this line. */
export const LIST_OFFLINE = "Can't reach the server. This is the list as it last loaded.";
/** A change got no answer: it may have gone through, so nothing is retried; the list is read again. */
export const CHANGE_NO_ANSWER = "No answer from the server, so that change may not have gone through. The list shows where things stand once it loads again.";
/** A tap while the last status change is still on its way. */
export const BUSY = "Wait a moment: the last change is still on its way.";
export const LOCKED_STARTED = "Closed: the tournament has started";
export const LOCKED_CANCELLED = "Closed: the event is cancelled";

/** What a row's sheet offers, in this order. */
export type SignupAction = "add" | "confirm" | "restore" | "remove" | "remove-from-players";

export type SignupRow = {
  registration: Registration;
  /** A player in the event carries this sign-up's id. */
  inPlayers: boolean;
  /** That player's id, or null. */
  playerId: string | null;
  /** Place on the waiting list, 1 = next to get a spot; null in the other sections. */
  place: number | null;
  /** Came off the waiting list while this tab was open (stays marked until the tab is opened again). */
  movedUp: boolean;
  actions: SignupAction[];
};

export type SignupsView = {
  open: boolean;
  cap: number | null;
  /** LOCKED_STARTED or LOCKED_CANCELLED when the open switch can't be used, else null. */
  locked: string | null;
  /** In the server's line order. */
  confirmed: SignupRow[];
  /** In the server's line order (who gets the next spot first). */
  waiting: SignupRow[];
  /** Cancelled by the player, most recent first. No Restore. */
  cancelled: SignupRow[];
  /** Removed by the director, with Restore. */
  removed: SignupRow[];
  /** Confirmed sign-ups not in the player list yet ("Add N to the event"); empty when locked. */
  toAdd: Registration[];
  /** Spots left, or null for no limit. */
  spotsLeft: number | null;
  /** Confirmed beyond the cap after the director lowered it (nobody is removed for it), else 0. */
  overCap: number;
};

const notBuilt = (name: string, ...given: unknown[]): never => {
  throw new Error(`DMS3: ${name} is not built yet (${given.length} given)`);
};

/** The director's contact line for one sign-up, as the web shows it: phone · email · Fargo 600 · Skill 5 · ID 1234. Only this tab shows it. */
export const contactLine = (r: Registration): string => notBuilt("contactLine", r);

/** What the spots field holds: a whole number from 0 (no limit) to MAX_CAP, in parseWhole's words when it isn't. */
export const parseSpots = (text: string): Typed => notBuilt("parseSpots", text);

/**
 * The tab's view of `list` for event `t`. With `previous` (the view on screen), rows whose
 * content did not change are the same objects, a list that did not change answers `previous`
 * itself, and movedUp marks carry over.
 */
export function signupsView(t: Tournament, list: SignupAdminReply, previous?: SignupsView | null): SignupsView {
  return notBuilt("signupsView", t, list, previous);
}

export type ChangeResult =
  | { ok: true }
  | { ok: false; reason: "busy" | "loading" | "spots" | "refused" | "not-director" | "no-answer"; message: string };

export type SignupsState = {
  /** Null until the first answer, and again once the key is refused. */
  list: SignupAdminReply | null;
  /** LIST_OFFLINE, the server's refusal, or null. */
  problem: string | null;
  /** The server said this phone's key is not the event's: the list is dropped and nothing is asked again. */
  notDirector: boolean;
  /** A status change is on its way. */
  moving: boolean;
};

export type RefreshResult = "shown" | "skipped" | "dropped" | "offline" | "refused";

export type SignupsController = {
  state(): SignupsState;
  /** Called on every state change. Returns the unsubscribe. */
  subscribe(listener: (state: SignupsState) => void): () => void;
  /**
   * One read of the list. "skipped": a read is already on its way, or the key was refused.
   * "dropped": it was asked before a change of the director's came back, so its answer is
   * older than what the director just did and is not shown.
   */
  refresh(): Promise<RefreshResult>;
  /** The open/close tap: flips `shownOpen`. Typed spots (from the field, not yet saved) go with it; a bad one sends nothing. */
  toggle(shownOpen: boolean, typed: Typed | null): Promise<ChangeResult>;
  /** The spots field was committed: 0 is no limit. */
  setSpots(spots: number): Promise<ChangeResult>;
  /** Confirm, waitlist or remove one sign-up by its id. One at a time; reads the list again after. */
  move(registrationId: string, status: RegistrationStatus): Promise<ChangeResult>;
};

export function createSignupsController(deps: { id: string; key: string; server: SignupServer }): SignupsController {
  return notBuilt("createSignupsController", deps.id);
}

/** Runs `run` now and every `every` ms until stopped. A tick while the last run is still going is skipped. start() twice runs one loop. */
export function createPoller(opts: { every: number; run: () => Promise<unknown> }): { start(): void; stop(): void } {
  return notBuilt("createPoller", opts.every);
}
