// The Sign-ups tab without React (contract: apps/mobile/tests/dms3-contract.md): how the list is shown (sections, line order, row actions, moved-up marks,
// rows that keep their place between polls), the spots field, the poll and the director's
// changes. Plain .ts with no React Native import, so Node runs it.
//
// Players' phones, emails and Fargo IDs are personal data. They are shown only on this tab,
// to the director, and kept only in memory: never written to the phone's storage, never in
// a log, a message, an address or Sentry.

import type { ServerSignupChange } from "@runout/api/client";
import type { SignupAdminReply } from "@runout/api/contract";
import { capFromSpots, settingsSender, spotsRefused, toggleOpen, type SettingsSaved, type SignupSettings } from "@runout/domain/director/signup-settings";
import type { Tournament } from "@runout/domain/engine";
import { parseWhole, type Typed } from "@runout/domain/money";
import { cancelledByPlayers, MAX_CAP, spotsLeft as spotsLeftFor, type Registration, type RegistrationStatus, type SignupDetails } from "@runout/domain/signup";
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

/** The settings route answered "not here" (an older server): nothing was changed. */
/**
 * The question Move up asks first when no spot is left (QA F10): moving up then puts the event
 * over its spots. Null when a spot is free or there is no limit, so Move up goes straight on.
 */
export function moveUpQuestion(name: string, spotsLeft: number | null): string | null {
  if (spotsLeft == null || spotsLeft > 0) return null;
  return `No spots left. Move ${name} up anyway? The event goes over its spots; nobody is taken off for it.`;
}

export const NOT_ON_THIS_SERVER = "This server can't take that change from the phone yet. Nothing was changed.";
const STILL_LOADING = "Sign-ups are still loading. Try again in a moment.";

/** The director's contact line for one sign-up, as the web shows it: phone · email · Fargo 600 · Skill 5 · ID 1234. Only this tab shows it. */
export const contactLine = (r: Registration): string =>
  [r.phone, r.email, r.fargoRating != null && `Fargo ${r.fargoRating}`, r.skill != null && `Skill ${r.skill}`, r.fargoId && `ID ${r.fargoId}`].filter(Boolean).join(" · ");

/** What the spots field holds: a whole number from 0 (no limit) to MAX_CAP, in parseWhole's words when it isn't. */
export const parseSpots = (text: string): Typed => parseWhole(text, { min: 0, max: MAX_CAP });

/**
 * The tab's view of `list` for event `t`. With `previous` (the view on screen), rows whose
 * content did not change are the same objects, a list that did not change answers `previous`
 * itself, and movedUp marks carry over.
 */
export function signupsView(t: Tournament, list: SignupAdminReply, previous?: SignupsView | null): SignupsView {
  const locked = t.cancelled ? LOCKED_CANCELLED : t.status !== "setup" ? LOCKED_STARTED : null;
  const playerOf = new Map<string, string>();
  for (const p of t.players) if (p.registrationId) playerOf.set(p.registrationId, p.id);
  // Rows on screen by sign-up id, and who was waiting or already marked moved up.
  const before = new Map<string, SignupRow>();
  const wasWaiting = new Set<string>();
  const wasMoved = new Set<string>();
  if (previous) {
    for (const r of [...previous.confirmed, ...previous.waiting, ...previous.cancelled, ...previous.removed]) before.set(r.registration.id, r);
    for (const r of previous.waiting) wasWaiting.add(r.registration.id);
    for (const r of previous.confirmed) if (r.movedUp) wasMoved.add(r.registration.id);
  }
  const row = (registration: Registration, place: number | null, movedUp: boolean, actions: SignupAction[]): SignupRow => {
    const playerId = playerOf.get(registration.id) ?? null;
    const next: SignupRow = { registration, inPlayers: playerId !== null, playerId, place, movedUp, actions };
    const old = before.get(registration.id);
    return old && sameRow(old, next) ? old : next;
  };
  const inPlayers = (r: Registration) => playerOf.has(r.id);

  const regs = list.registrations;
  const confirmed = regs
    .filter((r) => r.status === "confirmed")
    .map((r) => {
      const actions: SignupAction[] = inPlayers(r) ? [] : locked ? ["remove"] : ["add", "remove"];
      return row(r, null, wasWaiting.has(r.id) || wasMoved.has(r.id), actions);
    });
  const waiting = regs
    .filter((r) => r.status === "waitlisted")
    .map((r, i) => row(r, i + 1, false, inPlayers(r) ? ["confirm"] : ["confirm", "remove"]));
  const cancelled = cancelledByPlayers(regs).map((r) => row(r, null, false, inPlayers(r) && !locked ? ["remove-from-players"] : []));
  const removed = regs.filter((r) => r.status === "withdrawn" && r.cancelledAt == null).map((r) => row(r, null, false, ["restore"]));
  const toAdd = locked ? [] : confirmed.filter((r) => !r.inPlayers).map((r) => r.registration);
  const view: SignupsView = {
    open: list.open,
    cap: list.cap,
    locked,
    confirmed,
    waiting,
    cancelled,
    removed,
    toAdd,
    spotsLeft: spotsLeftFor(list.cap, confirmed.length),
    overCap: list.cap == null ? 0 : Math.max(0, confirmed.length - list.cap),
  };
  return previous && sameView(previous, view) ? previous : view;
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function sameRegistration(a: Registration, b: Registration): boolean {
  if (a === b) return true;
  const ka = Object.keys(a) as (keyof Registration)[];
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}

const sameRow = (a: SignupRow, b: SignupRow) =>
  a.inPlayers === b.inPlayers &&
  a.playerId === b.playerId &&
  a.place === b.place &&
  a.movedUp === b.movedUp &&
  a.actions.length === b.actions.length &&
  a.actions.every((x, i) => x === b.actions[i]) &&
  sameRegistration(a.registration, b.registration);

const sameView = (a: SignupsView, b: SignupsView) =>
  a.open === b.open &&
  a.cap === b.cap &&
  a.locked === b.locked &&
  a.spotsLeft === b.spotsLeft &&
  a.overCap === b.overCap &&
  sameItems(a.confirmed, b.confirmed) &&
  sameItems(a.waiting, b.waiting) &&
  sameItems(a.cancelled, b.cancelled) &&
  sameItems(a.removed, b.removed) &&
  sameItems(a.toAdd, b.toAdd);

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
  /**
   * Corrects one sign-up's name, phone and email (the Edit form; checked before by its corrector,
   * and again by the server). Reads the list again once it went through. Never sent again on no answer.
   * `phoneChanged`: the phone was among what changed, so the tab shows its fixed line (the server never
   * says whose a phone is).
   */
  edit(registrationId: string, details: SignupDetails): Promise<ChangeResult & { phoneChanged?: boolean }>;
};

/** Refusal codes that mean this phone's key is not the event's (see @runout/domain/director/refusal). */
const KEY_CODES = new Set(["no-key", "wrong-key", "rate-limited"]);

export function createSignupsController(deps: { id: string; key: string; server: SignupServer }): SignupsController {
  const { id, key, server } = deps;
  let state: SignupsState = { list: null, problem: null, notDirector: false, moving: false };
  const listeners = new Set<(s: SignupsState) => void>();
  const set = (patch: Partial<SignupsState>) => {
    state = { ...state, ...patch };
    for (const l of [...listeners]) l(state);
  };
  // Builds each settings change on the newest settings asked for and sends them in order (#161).
  const sender = settingsSender();
  // Counts the director's changes, so a read asked before one started is not shown.
  let changes = 0;
  let reading = 0;
  // Settings saves started and answered. A read asked when every started save had its answer,
  // and with none started since, holds the newest settings, so the sender is told of them even
  // when the list itself is dropped: else a status change during a spots save's reload leaves
  // the sender on the old spots and the next open tap sends them (#161).
  let settingsStarted = 0;
  let settingsAnswered = 0;

  const refuseKey = (message: string) => set({ list: null, problem: message, notDirector: true });

  const read = async (): Promise<RefreshResult> => {
    const asked = changes;
    const settingsAsked = settingsStarted;
    const settingsSettled = settingsAnswered === settingsStarted;
    reading++;
    let answer;
    try {
      answer = await server.list({ id, key });
    } finally {
      reading--;
    }
    if (answer.status === "refused" && KEY_CODES.has(answer.code)) {
      refuseKey(answer.message);
      return "refused";
    }
    if (state.notDirector) return "skipped";
    if (answer.status === "list" && settingsSettled && settingsAsked === settingsStarted) sender.loaded({ open: answer.list.open, cap: answer.list.cap });
    if (asked !== changes) return "dropped";
    if (answer.status === "list") {
      set({ list: answer.list, problem: null });
      return "shown";
    }
    if (answer.status === "refused") {
      set({ problem: answer.message });
      return "refused";
    }
    set({ problem: LIST_OFFLINE });
    return "offline";
  };

  const refresh = (): Promise<RefreshResult> => (state.notDirector || reading > 0 ? Promise.resolve("skipped") : read());

  /** The read after a change: always sent, even while a poll is on its way. */
  const reread = async () => {
    if (!state.notDirector) await read();
  };

  const notDirector = (): ChangeResult => ({ ok: false, reason: "not-director", message: state.problem ?? "" });
  const before = (): ChangeResult | null => {
    if (state.notDirector) return notDirector();
    if (!state.list) return { ok: false, reason: "loading", message: STILL_LOADING };
    return null;
  };

  const settings = async (fn: (s: SignupSettings) => SignupSettings): Promise<ChangeResult> => {
    changes++;
    settingsStarted++;
    let noAnswer = false;
    const save = async (s: SignupSettings): Promise<SettingsSaved> => {
      let a;
      try {
        a = await server.settings({ id, key, open: s.open, cap: s.cap });
      } finally {
        settingsAnswered++;
      }
      if (a.status === "changed") return { ok: true };
      if (a.status === "refused") return { ok: false, error: a.message, notDirector: KEY_CODES.has(a.code) };
      if (a.status === "use-legacy") return { ok: false, error: NOT_ON_THIS_SERVER };
      noAnswer = true;
      return { ok: false, error: CHANGE_NO_ANSWER };
    };
    const result = await sender.change(fn, {
      save,
      reload: reread,
    });
    if (result.ok) return { ok: true };
    if (result.notDirector) {
      refuseKey(result.error);
      return notDirector();
    }
    if (noAnswer) return { ok: false, reason: "no-answer", message: CHANGE_NO_ANSWER };
    if (spotsRefused(result.error)) return { ok: false, reason: "spots", message: result.error };
    return { ok: false, reason: "refused", message: result.error };
  };

  const answerOf = (a: ServerSignupChange<unknown>): ChangeResult => {
    if (a.status === "changed") return { ok: true };
    if (a.status === "refused") {
      if (KEY_CODES.has(a.code)) {
        refuseKey(a.message);
        return notDirector();
      }
      return { ok: false, reason: "refused", message: a.message };
    }
    if (a.status === "use-legacy") return { ok: false, reason: "refused", message: NOT_ON_THIS_SERVER };
    return { ok: false, reason: "no-answer", message: CHANGE_NO_ANSWER };
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh,
    async toggle(shownOpen, typed) {
      const stop = before();
      if (stop) return stop;
      if (typed && !typed.ok) return { ok: false, reason: "spots", message: `Spots: ${typed.error}` };
      return settings(toggleOpen(shownOpen, typed ? typed.value : null));
    },
    async setSpots(spots) {
      const stop = before();
      if (stop) return stop;
      return settings((s) => ({ ...s, cap: capFromSpots(spots) }));
    },
    async move(registrationId, status) {
      const stop = before();
      if (stop) return stop;
      if (state.moving) return { ok: false, reason: "busy", message: BUSY };
      changes++;
      set({ moving: true });
      try {
        // Never sent again on no answer: it may have gone through.
        const result = answerOf(await server.status({ id, key, registrationId, status }));
        await reread();
        return result;
      } finally {
        set({ moving: false });
      }
    },
    async edit(registrationId, details) {
      const stop = before();
      if (stop) return stop;
      changes++;
      const answer = await server.details({ id, key, registrationId, ...details });
      const result = answerOf(answer);
      // Read again after it went through; a refusal changed nothing, and the next poll reads anyway.
      if (result.ok) await reread();
      return result.ok && answer.status === "changed" && answer.value.fields.includes("phone") ? { ...result, phoneChanged: true } : result;
    },
  };
}

/** Runs `run` now and every `every` ms until stopped. A tick while the last run is still going is skipped. start() twice runs one loop. */
export function createPoller(opts: { every: number; run: () => Promise<unknown> }): { start(): void; stop(): void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    Promise.resolve()
      .then(opts.run)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  };
  return {
    start() {
      if (timer !== null) return;
      timer = setInterval(tick, opts.every);
      tick();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
