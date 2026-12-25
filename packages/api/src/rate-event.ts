// "Rate these matches" on the director's finish screen, web and phone (lead decision,
// 2026-12-25 06:40 UTC): when an event is finished, the director can send its matches to the
// rankings with one explicit tap and a confirm. Nothing rates by itself. The send is the
// rankings desk's own route (POST /api/v1/rankings/events/:eventId/results, rankings-handle.ts),
// so every rule stays on the server: a venue staff sign-in, the director key, the game type, a
// finished singles event, players without a sign-up record skipped, a resend only updating.
// This file only counts what would count (eventResults, the server's own rule), says in plain
// words why an event can't be rated yet, and makes sure one confirm sends once.
// Pure: the calls and the device's memory are passed in, so both apps share it and tests use fakes.

import { EVENT_REFUSALS, GAME_TYPES, eventResults, type EventForResults, type GameType } from "@runout/domain/rating";

/** How a call ended, in the shape both apps' call helpers already answer. Never thrown. */
export type RateOutcome<T> = { ok: true; data: T } | { ok: false; code: string; message: string; status: number };

export type StaffVenue = { venueId: string; name: string };

export type RateCalls = {
  /** The signed-in account's halls (GET /api/v1/venues). */
  venues(): Promise<RateOutcome<{ venues: StaffVenue[] }>>;
  /** The rankings desk's send (POST /api/v1/rankings/events/:eventId/results). */
  send(eventId: string, body: { directorKey: string; venueId: string; gameType: GameType }): Promise<RateOutcome<{ recorded: number; skipped: number }>>;
};

/** What this device remembers after a send, so the screen can say "Already rated". */
export type RatedMark = { at: number; recorded: number; skipped: number; venueId: string; venueName: string; gameType: GameType };

/** A small key-value store: localStorage on the web, the phone's copy store. Never holds a key. */
export type RateKv = { getItem(name: string): Promise<string | null> | string | null; setItem(name: string, value: string): Promise<void> | void };

export const rateMarkName = (eventId: string) => `runout-rated-${eventId}`;

export const GAME_NAMES: Record<GameType, string> = {
  "8-ball": "8-ball",
  "9-ball": "9-ball",
  "10-ball": "10-ball",
  "straight-pool": "Straight pool",
  "one-pocket": "One pocket",
  banks: "Banks",
  other: "Other",
};

export const GAME_CHOICES = GAME_TYPES.map((g) => ({ value: g, label: GAME_NAMES[g] }));

/** A stored mark, or null when it is missing or not one (an old or broken entry reads as never rated). */
export function readMark(text: string | null): RatedMark | null {
  if (!text) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const m = (v ?? {}) as Partial<RatedMark>;
  const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!whole(m.at) || !whole(m.recorded) || !whole(m.skipped)) return null;
  if (typeof m.venueId !== "string" || typeof m.venueName !== "string" || !GAME_TYPES.includes(m.gameType as GameType)) return null;
  return { at: m.at!, recorded: m.recorded!, skipped: m.skipped!, venueId: m.venueId, venueName: m.venueName, gameType: m.gameType as GameType };
}

export const WORDS = {
  button: "Rate these matches",
  again: "Rate them again",
  yes: "Yes, change the ratings",
  no: "Not now",
  sending: "Sending to the rankings",
  checking: "Checking your sign-in.",
  signedOut: "Ratings are kept by hall. Sign in with your hall staff account to rate these matches.",
  off: "Ratings aren't switched on here yet.",
  noVenue: "Only a hall's staff can rate matches played there. Ask the hall's owner to add your account as staff.",
  pickVenue: "Pick the hall where these matches were played.",
  pickGame: "Pick the game these matches were played in. Ratings are kept per game.",
  nothingAuto: "Nothing is rated until you send it.",
} as const;

/** How many of the event's matches would count, or why none can (the server's words). */
export function rateCount(event: EventForResults): { ok: true; count: number } | { ok: false; reason: string } {
  const found = eventResults(event);
  return found.ok ? { ok: true, count: found.results.length } : { ok: false, reason: EVENT_REFUSALS[found.refusal] };
}

export type Access =
  | { kind: "checking" }
  | { kind: "signed-out" }
  | { kind: "off" }
  | { kind: "no-venue" }
  | { kind: "ready"; venues: StaffVenue[] }
  | { kind: "error"; message: string };

export type RateState = {
  access: Access;
  venueId: string | null;
  gameType: GameType | null;
  /** idle, asking for the confirm, or one send on its way. */
  step: "idle" | "confirm" | "sending";
  /** The last send's answer, while this screen is open. */
  result: { ok: true; recorded: number; skipped: number } | { ok: false; message: string } | null;
  /** What this device sent before, if anything. */
  mark: RatedMark | null;
};

export const START: RateState = { access: { kind: "checking" }, venueId: null, gameType: null, step: "idle", result: null, mark: null };

const matches = (n: number) => (n === 1 ? "1 match" : `${n} matches`);

const leftOut = (skipped: number) => (skipped ? `, ${matches(skipped)} left out (a player with no sign-up record)` : "");

export type RateView = {
  /** The heading line: how many matches would count, or null when none can. */
  countLine: string | null;
  /** Why the button can't be pressed now, in plain words, or null. */
  problem: string | null;
  canAsk: boolean;
  button: string;
  /** Pickers to show: the hall only when there is more than one, the game always once signed in. */
  pickVenue: boolean;
  pickGame: boolean;
  venues: StaffVenue[];
  confirming: boolean;
  sending: boolean;
  confirmLine: string | null;
  resultLine: string | null;
  resultOk: boolean;
  alreadyLine: string | null;
};

/**
 * What a send does to an earlier one. The server updates the same rows on a resend (it never
 * counts a match twice), and the game sent last is the one they count in, so the confirm says so
 * every time: this device's note when it has one, and always, because another device may have
 * sent them without leaving a note here.
 */
function resendLine(mark: RatedMark | null, game: string): string {
  if (!mark) return `If these were rated before, from this or another device, sending updates them to ${game}; nothing counts twice.`;
  const before = GAME_NAMES[mark.gameType];
  if (before !== game) return `These were rated as ${before} before. Sending updates them to ${game}; nothing counts twice.`;
  return "Sending again updates the earlier send; nothing counts twice.";
}

const venueName = (s: RateState) => (s.access.kind === "ready" ? (s.access.venues.find((v) => v.venueId === s.venueId)?.name ?? null) : null);

/** Everything the card shows, from the event and the state. */
export function rateView(event: EventForResults, s: RateState): RateView {
  const count = rateCount(event);
  const venues = s.access.kind === "ready" ? s.access.venues : [];
  const problem = !count.ok
    ? count.reason
    : s.access.kind === "checking"
      ? WORDS.checking
      : s.access.kind === "signed-out"
        ? WORDS.signedOut
        : s.access.kind === "off"
          ? WORDS.off
          : s.access.kind === "no-venue"
            ? WORDS.noVenue
            : s.access.kind === "error"
              ? s.access.message
              : !s.venueId
                ? WORDS.pickVenue
                : !s.gameType
                  ? WORDS.pickGame
                  : null;
  const hall = venueName(s);
  const game = s.gameType ? GAME_NAMES[s.gameType] : null;
  const ready = count.ok && s.access.kind === "ready";
  return {
    countLine: count.ok ? `${matches(count.count)} can count toward player ratings. ${WORDS.nothingAuto}` : null,
    problem,
    canAsk: problem === null && s.step === "idle",
    button: s.mark || s.result?.ok ? WORDS.again : WORDS.button,
    pickVenue: ready && venues.length > 1,
    pickGame: ready,
    venues,
    confirming: s.step === "confirm",
    sending: s.step === "sending",
    confirmLine: count.ok && hall && game ? `Rate ${matches(count.count)} as ${game} at ${hall}? Ratings will change for everyone who played in them. ${resendLine(s.mark, game)}` : null,
    resultLine: !s.result ? null : s.result.ok ? `Rated: ${matches(s.result.recorded)} sent to the rankings${leftOut(s.result.skipped)}.` : s.result.message,
    resultOk: s.result?.ok === true,
    alreadyLine:
      s.mark && !s.result?.ok
        ? `Already rated: ${matches(s.mark.recorded)} as ${GAME_NAMES[s.mark.gameType]} at ${s.mark.venueName}${leftOut(s.mark.skipped)}. Rate them again only if you changed a result.`
        : null,
  };
}

function accessFrom(r: RateOutcome<{ venues: StaffVenue[] }>): Access {
  if (r.ok) return r.data.venues.length ? { kind: "ready", venues: r.data.venues.map((v) => ({ venueId: v.venueId, name: v.name })) } : { kind: "no-venue" };
  if (r.code === "not-signed-in") return { kind: "signed-out" };
  if (r.code === "use-legacy" || r.code === "no-server") return { kind: "off" };
  return { kind: "error", message: r.message };
}

export type RateDeps = {
  calls: RateCalls;
  kv: RateKv;
  eventId: string;
  directorKey: string;
  /** The director's copy now, read at each step so a change since the screen opened counts. */
  event: () => EventForResults;
  now?: () => number;
};

export type RateMatches = ReturnType<typeof createRateMatches>;

/**
 * The card's steps. start() reads this device's mark and the account's halls; ask() opens the
 * confirm; confirm() sends once (a second tap while it is on its way sends nothing); back()
 * closes the confirm. stop() drops every answer that comes after the screen closed.
 */
export function createRateMatches(deps: RateDeps, emit: (s: RateState) => void) {
  let s: RateState = START;
  let stopped = false;
  const set = (next: Partial<RateState>) => {
    if (stopped) return;
    s = { ...s, ...next };
    emit(s);
  };
  const now = deps.now ?? Date.now;

  return {
    state: () => s,
    async start() {
      let mark: RatedMark | null = null;
      try {
        mark = readMark(await deps.kv.getItem(rateMarkName(deps.eventId)));
      } catch {
        mark = null;
      }
      set({ mark, gameType: s.gameType ?? mark?.gameType ?? null });
      const access = accessFrom(await deps.calls.venues());
      if (stopped) return;
      const venues = access.kind === "ready" ? access.venues : [];
      const keep = venues.find((v) => v.venueId === (s.venueId ?? mark?.venueId))?.venueId ?? null;
      set({ access, venueId: keep ?? (venues.length === 1 ? venues[0].venueId : null) });
    },
    pickVenue(venueId: string) {
      if (s.step === "sending" || s.access.kind !== "ready" || !s.access.venues.some((v) => v.venueId === venueId)) return;
      set({ venueId, step: "idle", result: null });
    },
    pickGame(gameType: GameType) {
      if (s.step === "sending" || !GAME_TYPES.includes(gameType)) return;
      set({ gameType, step: "idle", result: null });
    },
    ask() {
      if (!rateView(deps.event(), s).canAsk) return;
      set({ step: "confirm", result: null });
    },
    back() {
      if (s.step === "confirm") set({ step: "idle" });
    },
    async confirm() {
      if (s.step !== "confirm") return;
      const view = rateView(deps.event(), { ...s, step: "idle" });
      if (!view.canAsk || !s.venueId || !s.gameType) return set({ step: "idle" });
      const venueId = s.venueId;
      const gameType = s.gameType;
      const hall = venueName(s) ?? "";
      // Set before the call goes, so a second tap finds "sending" and sends nothing.
      set({ step: "sending" });
      const r = await deps.calls.send(deps.eventId, { directorKey: deps.directorKey, venueId, gameType });
      if (!r.ok) {
        if (r.code === "not-signed-in") return set({ step: "idle", access: { kind: "signed-out" }, result: { ok: false, message: WORDS.signedOut } });
        return set({ step: "idle", result: { ok: false, message: r.message } });
      }
      const mark: RatedMark = { at: now(), recorded: r.data.recorded, skipped: r.data.skipped, venueId, venueName: hall, gameType };
      // Kept even when the screen closed while the send was on its way: the ratings did change.
      try {
        await deps.kv.setItem(rateMarkName(deps.eventId), JSON.stringify(mark));
      } catch {
        // A full or locked store only loses the "Already rated" note; the ratings were sent.
      }
      set({ step: "idle", mark, result: { ok: true, recorded: r.data.recorded, skipped: r.data.skipped } });
    },
    stop() {
      stopped = true;
    },
  };
}
