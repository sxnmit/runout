// Me > My memberships: the signed-in person's venue memberships, with cancel, resume and
// remove. The same server routes as the web page (apps/events/components/memberships.tsx,
// served by packages/api/src/server/memberships.ts):
//   GET    /api/v1/memberships/me               the list
//   POST   /api/v1/memberships/me/:id/cancel    stop at the end of the paid period
//   POST   /api/v1/memberships/me/:id/resume    take a cancel back before it ends
//   DELETE /api/v1/memberships/me/:id           take an ended or unpaid one off the list
// Nothing here joins a plan, opens a checkout or charges: joining stays on the web.
// The server's rules decide; this only keeps the screen from offering what the server would
// refuse, and from calling a membership ended while Stripe still retries a payment for it.
// Pure: the screen's hook (lib/use-memberships.ts) passes in the app's api and the clock.

import type { MyMembership } from "@runout/api/membership-client";
import { cancelsNow, isMember, type MembershipStatus } from "@runout/domain/membership";
import { route, type Api, type ApiCall } from "./api.ts";

export type { MyMembership };

export const MEMBERSHIP_PATHS = {
  mine: "/memberships/me",
  cancel: (id: string) => route`/memberships/me/${id}/cancel`,
  resume: (id: string) => route`/memberships/me/${id}/resume`,
  remove: (id: string) => route`/memberships/me/${id}`,
} as const;

export type Tone = "good" | "wait" | "bad" | "muted";

export const STATUS_WORDS: Record<MembershipStatus, string> = {
  pending: "Waiting for payment",
  active: "Active",
  cancelling: "Ends soon",
  past_due: "Payment failed",
  cancelled: "Ended",
};

const TONES: Record<MembershipStatus, Tone> = { pending: "wait", active: "good", cancelling: "wait", past_due: "bad", cancelled: "muted" };

// TODO(hall-time): these dates use the phone's own time zone, as the web page does. Once
// @runout/domain/hall-time (only on preview/v1-look today) is in dev and GET /memberships/me
// carries each venue's zone, write them on the hall's clock with it instead.

/** A date as the phone shows it: "Jan 24, 2027". */
export const dayText = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });

const DAY_MS = 86_400_000;
const midnight = (ms: number) => {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};

/** How far off a date still to come is, in calendar days: "today", "tomorrow", "in 12 days". Null once it's past. */
export function soonText(at: number, now: number): string | null {
  if (at < now) return null;
  const days = Math.round((midnight(at) - midnight(now)) / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

/** The card's date block: what the date means, the date, and for one still to come how far off it is. */
export type DateLine = { label: "Renews" | "Ends" | "Paid through" | "Ended"; text: string; at: number; soon: string | null };

export type RowView = {
  label: string;
  tone: Tone;
  /** The plan and the date line in one sentence: when it renews, ends or ended (the card's spoken summary). */
  detail: string;
  /** The plan's name. */
  plan: string;
  /** The date that matters for this row, shown big on the card. Null while the first payment is unfinished. */
  date: DateLine | null;
  /** One line under the date when there's more to know (won't renew, a payment failed). */
  note: string | null;
  /** Still a member now (member prices apply). */
  live: boolean;
  /** "atPeriodEnd": stops when the paid period ends. "now": a failed renewal past its period ends at once. null: no cancel. */
  cancel: "atPeriodEnd" | "now" | null;
  resume: boolean;
  remove: boolean;
};

export function rowView(m: MyMembership, now: number): RowView {
  const live = isMember(m, now);
  // A failed renewal past its period is not ended: Stripe keeps retrying until it is cancelled.
  const overdue = cancelsNow(m, now);
  const status: MembershipStatus = live || overdue || m.status === "pending" ? m.status : "cancelled";
  const cancel = overdue ? "now" : live && m.status !== "cancelling" ? "atPeriodEnd" : null;
  const end = m.periodEnd;
  const plan = m.planName || "Membership";
  let when = "";
  let date: DateLine | null = null;
  let note: string | null = null;
  const line = (label: DateLine["label"], at: number): DateLine => ({ label, text: dayText(at), at, soon: label === "Ended" ? null : soonText(at, now) });
  if (m.status === "pending") {
    when = "Payment not finished, nothing charged";
    note = "The first payment wasn't finished, so nothing was charged and it hasn't started.";
  } else if (end !== null) {
    if (live && m.status === "cancelling") {
      date = line("Ends", m.cancelAt ?? end);
      when = `Ends ${date.text}, won't renew`;
      note = "Cancelled: it won't renew and nothing more is charged. Member prices apply until it ends.";
    } else if (live && m.status === "past_due") {
      date = line("Paid through", end);
      when = `Paid through ${date.text}, Stripe is retrying the renewal`;
      note = "The renewal payment failed. Stripe is trying it again; you're still a member until this date.";
    } else if (live) {
      date = line("Renews", end);
      when = `Renews ${date.text}`;
    } else if (overdue) {
      date = line("Paid through", end);
      when = `Paid through ${date.text}, the renewal payment failed`;
      note = "The renewal payment failed and the paid time is over. Stripe keeps retrying until you end it.";
    } else {
      date = line("Ended", m.cancelAt !== null && m.cancelAt < end ? m.cancelAt : end);
      when = `Ended ${date.text}`;
    }
  }
  return {
    label: STATUS_WORDS[status],
    tone: TONES[status],
    detail: when ? `${plan} · ${when}` : plan,
    plan,
    date,
    note,
    live,
    cancel,
    resume: live && m.status === "cancelling",
    remove: !live && !overdue,
  };
}

/** Running ones first, then waiting, then ended; the newest end date first within each. */
export function ordered(rows: MyMembership[], now: number): MyMembership[] {
  const rank = (m: MyMembership) => (isMember(m, now) || cancelsNow(m, now) ? 0 : m.status === "pending" ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || (b.periodEnd ?? 0) - (a.periodEnd ?? 0) || a.venueName.localeCompare(b.venueName));
}

/** The list in two parts: Current (running, overdue or waiting for payment) and Past (ended). Keeps the order given. */
export function split(rows: MyMembership[], now: number): { current: MyMembership[]; past: MyMembership[] } {
  const over = (m: MyMembership) => !isMember(m, now) && !cancelsNow(m, now) && m.status !== "pending";
  return { current: rows.filter((m) => !over(m)), past: rows.filter(over) };
}

// ---- the list's state ---------------------------------------------------------------------

export type ListState =
  /** This build has no sign-in (no Supabase settings), or no server address. */
  | { kind: "off"; message: string }
  | { kind: "loading" }
  | { kind: "signed-out" }
  /** No answer from Runout and nothing loaded yet. */
  | { kind: "offline"; message: string }
  | { kind: "error"; message: string }
  /**
   * `stale`: the last reread got no answer, so this is what was loaded before. `holder`: the
   * person's name as a hall's member list shows it; `checkedAt`: when Runout last answered (the
   * member pass says how current it is). Both left out by older callers.
   */
  | { kind: "ready"; rows: MyMembership[]; stale: string | null; holder?: string | null; checkedAt?: number };

export const OFF_WORDS = "This version of the app can't sign in, so memberships aren't available here.";
const NO_SERVER = "This version of the app isn't set up to reach Runout.";

const isOffline = (code: string) => code === "offline" || code === "timeout";

/** What a list read means for the screen. `before` is what was on screen, kept when the reread gets no answer. */
export function listFrom(reply: ApiCall<{ memberships: MyMembership[]; holder?: string | null }>, before: ListState, at?: number): ListState {
  if (reply.ok) {
    const rows = Array.isArray(reply.data?.memberships) ? reply.data.memberships : [];
    if (at === undefined) return { kind: "ready", rows, stale: null };
    return { kind: "ready", rows, stale: null, holder: typeof reply.data?.holder === "string" ? reply.data.holder : null, checkedAt: at };
  }
  if (reply.code === "not-signed-in") return { kind: "signed-out" };
  if (reply.code === "no-server") return { kind: "off", message: NO_SERVER };
  if (isOffline(reply.code)) {
    if (before.kind === "ready") return { ...before, stale: "Couldn't reach Runout, so this is what was loaded before. Pull down to try again." };
    return { kind: "offline", message: reply.message };
  }
  if (before.kind === "ready") return { ...before, stale: reply.message };
  return { kind: "error", message: reply.message };
}

// ---- the confirm steps and what each tap sends ------------------------------------------

export type Ask = { kind: "cancel" | "remove"; id: string };

export type SheetWords = { title: string; body: string; confirm: string; busy: string; keep: string };

/** The confirm sheet's words: what happens, and for a cancel, when it ends. */
export function sheetWords(ask: Ask, m: MyMembership, now: number): SheetWords {
  const where = m.venueName || "this venue";
  if (ask.kind === "remove") {
    return {
      title: "Remove from your list?",
      body:
        m.status === "pending"
          ? `The unfinished ${m.planName || "membership"} at ${where} comes off your list. Nothing was charged for it.`
          : `The ended ${m.planName || "membership"} at ${where} comes off your list. This can't be undone.`,
      confirm: "Remove",
      busy: "Removing",
      keep: "Keep it",
    };
  }
  if (cancelsNow(m, now)) {
    return {
      title: "End this membership now?",
      body:
        m.periodEnd !== null
          ? `The renewal payment for ${where} failed and the paid time ended ${dayText(m.periodEnd)}. It ends now: Stripe stops retrying the payment and nothing more is charged.`
          : `The renewal payment for ${where} failed and its paid time is over. It ends now: Stripe stops retrying the payment and nothing more is charged.`,
      confirm: "End membership",
      busy: "Ending",
      keep: "Keep it",
    };
  }
  const until = m.periodEnd !== null ? dayText(m.periodEnd) : "the end of the paid period";
  const soon = m.periodEnd !== null ? soonText(m.periodEnd, now) : null;
  return {
    title: "Cancel your membership?",
    body: `You stay a member at ${where} until ${until}${soon ? ` (${soon})` : ""}, so member prices still apply until then. On that day it stops: it won't renew and nothing more is charged. You can keep it any time before then.`,
    confirm: "Cancel membership",
    busy: "Cancelling",
    keep: "Keep my membership",
  };
}

export type ActKind = "cancel" | "resume" | "remove";

/** The one call a confirmed tap sends. Every one needs the sign-in and sends no body. */
export function send(api: Api, kind: ActKind, id: string): Promise<ApiCall<unknown>> {
  if (kind === "cancel") return api.post(MEMBERSHIP_PATHS.cancel(id), undefined, { auth: "required" });
  if (kind === "resume") return api.post(MEMBERSHIP_PATHS.resume(id), undefined, { auth: "required" });
  return api.delete(MEMBERSHIP_PATHS.remove(id), undefined, { auth: "required" });
}

/** What the screen says after a call worked. `m` is the membership as it was before the call. */
export function doneWords(kind: ActKind, m: MyMembership, now: number): string {
  if (kind === "remove") return "Removed from your list.";
  if (kind === "resume") return m.periodEnd !== null ? `Resumed. It renews on ${dayText(m.periodEnd)}.` : "Resumed. Your membership keeps renewing.";
  if (cancelsNow(m, now)) return "Ended. Stripe stops retrying the payment.";
  return m.periodEnd !== null ? `Cancelled. You stay a member until ${dayText(m.periodEnd)}.` : "Cancelled.";
}

/** The list right after a call worked, before the reread: the server's answer for that row, or the row gone. */
export function afterDone(rows: MyMembership[], kind: ActKind, id: string, data: unknown): MyMembership[] {
  if (kind === "remove") return rows.filter((m) => m.id !== id);
  const next = (data as { membership?: Partial<MyMembership> } | null)?.membership;
  if (!next || next.id !== id) return rows;
  return rows.map((m) => (m.id === id ? { ...m, ...next, planName: m.planName, venueName: m.venueName } : m));
}

// ---- the screen's controller ------------------------------------------------------------

export type ScreenState = {
  list: ListState;
  /** The confirm sheet, when open. */
  ask: Ask | null;
  /** A call is running: every button waits. */
  busy: ActKind | null;
  /** Why the last confirmed step didn't work (shown on the sheet, or above the list for a resume). */
  error: string | null;
  /** What the last step did. */
  said: string | null;
  refreshing: boolean;
  /** The clock when the list was last read or changed: what "renews" and "ended" are judged by. */
  now: number;
};

export const START: ScreenState = { list: { kind: "loading" }, ask: null, busy: null, error: null, said: null, refreshing: false, now: 0 };

export type MembershipsDeps = {
  api: Api;
  now: () => number;
  /** False when this build has no sign-in at all. */
  signInOn: boolean;
};

/**
 * The screen's steps over one state. `emit` gets every new state. One call at a time: a tap
 * while a call runs is ignored, so a double tap never sends twice.
 */
export function createMemberships(deps: MembershipsDeps, emit: (s: ScreenState) => void, first: ScreenState = START) {
  let state: ScreenState = deps.signInOn ? { ...first, now: deps.now() } : { ...first, list: { kind: "off", message: OFF_WORDS }, now: deps.now() };
  let reading = false;
  // Bumped when the account changes, so a read sent for the last account never lands.
  let gen = 0;
  const set = (patch: Partial<ScreenState>) => {
    state = { ...state, ...patch };
    emit(state);
  };
  const find = (id: string) => (state.list.kind === "ready" ? state.list.rows.find((m) => m.id === id) ?? null : null);

  async function load(pull = false): Promise<void> {
    if (!deps.signInOn) return emit(state);
    if (reading) return;
    reading = true;
    if (pull) set({ refreshing: true });
    else if (state.list.kind !== "ready") set({ list: { kind: "loading" } });
    const g = gen;
    const reply = await deps.api.get<{ memberships: MyMembership[]; holder?: string | null }>(MEMBERSHIP_PATHS.mine, { auth: "required" });
    if (g !== gen) return;
    reading = false;
    const at = deps.now();
    set({ list: listFrom(reply, state.list, at), refreshing: false, now: at });
  }

  /**
   * Someone signed in or out: drop what's on screen before reading again, so one person's
   * memberships never show to the next on a shared phone, even when the reread gets no answer.
   */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    reading = false;
    // A cancel, resume or remove still running for the last account is dropped when it answers
    // (see run), so its buttons don't wait on it.
    set({ list: { kind: "loading" }, ask: null, busy: null, error: null, said: null, refreshing: false });
    await load();
  }

  /** Opens the confirm sheet. Sends nothing. */
  function ask(kind: Ask["kind"], id: string) {
    if (state.busy || !find(id)) return;
    set({ ask: { kind, id }, error: null, said: null });
  }

  function close() {
    if (state.busy) return;
    set({ ask: null, error: null });
  }

  async function run(kind: ActKind, id: string): Promise<void> {
    const m = find(id);
    if (state.busy || !m) return;
    const now = deps.now();
    const g = gen;
    set({ busy: kind, error: null, said: null });
    const reply = await send(deps.api, kind, id);
    // Someone signed in or out while the call ran: its notice and rows were the last
    // account's, so none of it lands on the next person's screen.
    if (g !== gen) return;
    if (!reply.ok) {
      // A cancel or remove keeps its sheet open with the reason; a resume shows it above the list.
      set({ busy: null, error: reply.code === "not-signed-in" ? "Sign in again to do this." : reply.message });
      if (reply.code === "not-signed-in") set({ ask: null, list: { kind: "signed-out" } });
      return;
    }
    const was = state.list.kind === "ready" ? state.list : null;
    const rows = was ? afterDone(was.rows, kind, id, reply.data) : [];
    // The name and the last check stay as they were (the reread updates them).
    const facts = was?.checkedAt !== undefined ? { holder: was.holder ?? null, checkedAt: was.checkedAt } : {};
    set({ busy: null, ask: null, said: doneWords(kind, m, now), list: { kind: "ready", rows, stale: null, ...facts }, now: deps.now() });
    await load(true);
  }

  /** The sheet's confirm button. */
  async function confirm(): Promise<void> {
    if (!state.ask) return;
    await run(state.ask.kind, state.ask.id);
  }

  /** Keep my membership: no sheet, since it only takes back a cancel. */
  async function resume(id: string): Promise<void> {
    if (state.ask) return;
    await run("resume", id);
  }

  return { load, reset, ask, close, confirm, resume, state: () => state };
}

export type MembershipsController = ReturnType<typeof createMemberships>;
