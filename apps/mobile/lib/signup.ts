// The logic behind the sign-up screen (/signup/<event id>): the form's field errors, the
// Register button, sending a sign-up (waiting while offline, never making a second entry),
// what the confirmation says, and the Privacy and Terms links.
// Pure: the server wrapper, the code store, the wait and the page opener are passed in,
// so tests run it without a phone. The screen is app/signup/[id]/index.tsx.
//
// The private code in a sign-up's answer is the player's secret (lib/signup-codes.ts): it goes
// straight into the code store and nowhere else. Nothing here logs, returns or links it.

import { checkSignup, type SignupInput } from "@runout/domain/signup";
import type { SignupBody, SignupReply, SignupSummary } from "@runout/api/contract";
import { route, MESSAGES, type Api, type ApiCall } from "./api.ts";
import { WEB_ORIGIN, webUrl } from "./links.ts";
import type { SignupCodes } from "./signup-codes.ts";

/** What the player has typed, every field as text. */
export type SignupForm = { name: string; phone: string; email: string; fargoRating: string; skill: string; fargoId: string };
export type FieldKey = keyof SignupForm;
/** One message per field that has a problem, in checkSignup's words. */
export type FieldErrors = Partial<Record<FieldKey, string>>;

export const FIELDS: readonly FieldKey[] = ["name", "phone", "email", "fargoRating", "skill", "fargoId"];

export const emptyForm = (): SignupForm => ({ name: "", phone: "", email: "", fargoRating: "", skill: "", fargoId: "" });

// A number field as the web form reads it: blank is null, anything else Number(), so a
// "512.5" or "abc" reaches checkSignup and gets its words.
const numberOf = (s: string): number | null => (s.trim() === "" ? null : Number(s));

const inputOf = (f: SignupForm): SignupInput => ({
  name: f.name,
  phone: f.phone,
  email: f.email,
  fargoRating: numberOf(f.fargoRating),
  skill: numberOf(f.skill),
  fargoId: f.fargoId,
});

/** The body of POST /api/v1/events/:id/signups: every field, as typed. */
export const toSignupBody = (f: SignupForm): SignupBody => {
  const input = inputOf(f);
  // JSON has no NaN: a field that isn't a number never gets past fieldErrors, so null is safe.
  const n = (x: number | null) => (x === null || Number.isNaN(x) ? null : x);
  return { name: input.name, phone: input.phone, email: input.email, fargoRating: n(input.fargoRating), skill: n(input.skill), fargoId: input.fargoId };
};

// A form with every field fine. Each field's own problems are found by putting just that
// field into it, so the words stay checkSignup's and nothing here repeats them.
const GOOD: SignupForm = { name: "A", phone: "905-555-0101", email: "", fargoRating: "", skill: "", fargoId: "" };
const problemsOf = (field: FieldKey, value: string) => checkSignup(inputOf({ ...GOOD, [field]: value }));

/** The form's problems, each on its field, in the words the web form shows (checkSignup). */
export function fieldErrors(f: SignupForm): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of FIELDS) {
    const [first] = problemsOf(field, f[field]);
    if (first) errors[field] = first;
  }
  return errors;
}

// Every message checkSignup can give, with its field, for reading the server's words back onto fields.
const BAD_VALUES: Record<FieldKey, string[]> = {
  name: ["", "x".repeat(61), "A\u200bB"],
  phone: ["", "x"],
  email: ["x"],
  fargoRating: ["1"],
  skill: ["0"],
  fargoId: ["x"],
};
let catalogue: { field: FieldKey; message: string }[] | null = null;
const knownMessages = () =>
  (catalogue ??= FIELDS.flatMap((field) => BAD_VALUES[field].flatMap((v) => problemsOf(field, v).map((message) => ({ field, message })))));

/** The server's "invalid" message read back onto fields: the known problems it names. */
function errorsInMessage(message: string): FieldErrors {
  const errors: FieldErrors = {};
  for (const { field, message: m } of knownMessages()) if (!errors[field] && message.includes(m)) errors[field] = m;
  return errors;
}

// ---------------------------------------------------------------------------
// The button.

export type ButtonState = { kind: "open"; label: "Register" | "Join the waiting list"; full: boolean } | { kind: "closed"; message: string };

/** What the Register button reads, or why there is none. Null: the event takes no sign-ups. */
export function buttonState(s: SignupSummary | null): ButtonState {
  if (!s) return { kind: "closed", message: "This event isn't taking sign-ups." };
  if (s.started) return { kind: "closed", message: "This tournament has already started." };
  if (!s.open) return { kind: "closed", message: "Sign-ups are closed for now." };
  const full = s.cap !== null && s.confirmed.length >= s.cap;
  return { kind: "open", label: full ? "Join the waiting list" : "Register", full };
}

/** How many are waiting, counting the player who just joined. */
export const waitingLine = (n: number) =>
  n <= 1 ? "You're the only one on the waiting list." : `${n} people are on the waiting list, counting you.`;

// ---------------------------------------------------------------------------
// Sending.

/** The answer the screen keeps: the reply without its code. */
export type PublicReply = { status: "confirmed" | "waitlisted" } | { status: "listed"; privateLinks?: true };

export type DoneResult = {
  kind: "done";
  reply: PublicReply;
  /** The sign-up summary read after the answer (for the waiting count), or null when that read failed. */
  summary: SignupSummary | null;
  /** False when the answer carried a code but the phone couldn't keep it. */
  codeSaved: boolean;
};

export type SendResult =
  | DoneResult
  | { kind: "invalid"; errors: FieldErrors; message: string | null }
  | { kind: "failed"; code: string; message: string }
  | { kind: "cancelled" }
  /** A send for this screen is already going: the second tap does nothing. */
  | { kind: "busy" };

/** What the screen says while a sign-up is on its way. */
export type SendState = { kind: "sending" } | { kind: "waiting"; message: string };

/** The old path's answer (registerPlayer in @runout/api). */
export type LegacyResult = { ok: true; value: SignupReply } | { ok: false; reason: string; error: string };

export type SenderOptions = {
  api: Api;
  codes: SignupCodes;
  /** Waits before the next try. Resolves early (or not at all) when `signal` stops. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** The old sign-up path, used only when the route answers use-legacy. */
  legacy?: (eventId: string, body: SignupBody) => Promise<LegacyResult>;
};

export const OFFLINE_WAIT = "You're offline. Your sign-up will go as soon as you're back online.";
export const SLOW_WAIT = "Runout is slow to answer. Trying again with the same details.";

/** Seconds between tries while offline: quick at first, then every 30 s. */
const RETRY_MS = [2_000, 4_000, 8_000, 15_000, 30_000];

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Words for a call that failed: a plain wait for rate-limited (Retry-After), else the message as given. */
export function failureMessage(call: Extract<ApiCall<unknown>, { ok: false }>): string {
  if (call.code !== "rate-limited") return call.message;
  const s = call.retryAfter;
  const wait = s === undefined ? "a minute" : s < 60 ? plural(Math.max(1, Math.ceil(s)), "second") : plural(Math.ceil(s / 60), "minute");
  return `Too many sign-ups from here. Wait ${wait} and try again.`;
}

const publicReply = (r: SignupReply): PublicReply =>
  r.status === "listed" ? (r.privateLinks ? { status: "listed", privateLinks: true } : { status: "listed" }) : { status: r.status };

export function createSignupSender({ api, codes, wait = sleep, legacy }: SenderOptions) {
  let inFlight = false;

  async function finish(eventId: string, form: SignupForm, reply: SignupReply): Promise<DoneResult> {
    let codeSaved = true;
    if (reply.status !== "listed" && reply.code) {
      try {
        await codes.put({ eventId, code: reply.code, name: form.name });
      } catch {
        // Never put the code into an error: say only that it wasn't kept.
        codeSaved = false;
      }
    }
    const fresh = await api.get<SignupSummary | null>(route`/events/${eventId}/signup`, { auth: "none" });
    return { kind: "done", reply: publicReply(reply), summary: fresh.ok ? fresh.data : null, codeSaved };
  }

  async function viaLegacy(eventId: string, form: SignupForm, body: SignupBody): Promise<SendResult> {
    if (!legacy) return { kind: "failed", code: "use-legacy", message: MESSAGES["use-legacy"] };
    const r = await legacy(eventId, body);
    if (r.ok) return finish(eventId, form, r.value);
    if (r.reason === "invalid") {
      const errors = errorsInMessage(r.error);
      return { kind: "invalid", errors, message: Object.keys(errors).length ? null : r.error };
    }
    return { kind: "failed", code: r.reason, message: r.error };
  }

  /**
   * Sends one sign-up. A bad form is never sent. With no answer (offline, or too slow), it
   * waits and sends the very same body again, until an answer comes or `signal` stops it: the
   * server finds a phone already on the list, so a retry never makes a second entry.
   */
  async function send(eventId: string, form: SignupForm, onState?: (s: SendState) => void, signal?: AbortSignal): Promise<SendResult> {
    const errors = fieldErrors(form);
    if (Object.keys(errors).length) return { kind: "invalid", errors, message: null };
    if (inFlight) return { kind: "busy" };
    inFlight = true;
    try {
      const body = toSignupBody(form);
      for (let attempt = 0; ; attempt++) {
        if (signal?.aborted) return { kind: "cancelled" };
        onState?.({ kind: "sending" });
        const call = await api.post<SignupReply>(route`/events/${eventId}/signups`, body, { auth: "none", signal });
        if (call.ok) return await finish(eventId, form, call.data);
        if (call.code === "cancelled" || signal?.aborted) return { kind: "cancelled" };
        if (call.code === "offline" || call.code === "timeout") {
          onState?.({ kind: "waiting", message: call.code === "offline" ? OFFLINE_WAIT : SLOW_WAIT });
          await wait(RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)], signal);
          continue;
        }
        if (call.code === "use-legacy") return await viaLegacy(eventId, form, body);
        if (call.code === "invalid") {
          const found = errorsInMessage(call.message);
          return { kind: "invalid", errors: found, message: Object.keys(found).length ? null : call.message };
        }
        return { kind: "failed", code: call.code, message: failureMessage(call) };
      }
    } finally {
      inFlight = false;
    }
  }

  return { send };
}

export type SignupSender = ReturnType<typeof createSignupSender>;

// ---------------------------------------------------------------------------
// The confirmation.

export type Confirmation = { title: string; lines: string[] };

/**
 * What the screen says after an answer. "listed" never says whether that person has a spot
 * (whoever typed the phone may not be its owner), so it reads the same for every event.
 */
export function confirmation(done: { kind?: "done"; reply: PublicReply; summary: SignupSummary | null }, opts: { entryFee: number; memberLine: string | null }): Confirmation {
  const { reply, summary } = done;
  if (reply.status === "listed") {
    return { title: "You're already on the list", lines: ["This number is already signed up for this event. Ask the host if you're not sure about your spot."] };
  }
  if (reply.status === "confirmed") {
    const fee = opts.entryFee > 0 ? `Entry is $${opts.entryFee}. Pay the host when you arrive.` : "There's no entry fee.";
    return { title: "You're in", lines: [fee, ...(opts.memberLine ? [opts.memberLine] : [])] };
  }
  return {
    title: "You're on the waiting list",
    lines: ["The host will contact you if a spot opens up.", ...(summary ? [waitingLine(summary.waitlisted)] : [])],
  };
}

// ---------------------------------------------------------------------------
// The member price line (the web's words, apps/events/lib/event-venue.ts).

const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;

export function memberPriceLine(price: { cents: number; member: boolean; venueName: string | null }, fullCents: number): string | null {
  if (!price.member || price.cents >= fullCents) return null;
  const where = price.venueName ? ` at ${price.venueName}` : "";
  return `Member price${where}: ${dollars(price.cents)} (you save ${dollars(fullCents - price.cents)}). Show your membership to the host when you pay.`;
}

/** The signed-in player's member price line for this event, or null (signed out, no saving, any failure). */
export async function fetchMemberPriceLine(api: Api, eventId: string, entryFee: number): Promise<string | null> {
  if (!Number.isFinite(entryFee) || entryFee <= 0) return null;
  const cents = Math.round(entryFee * 100);
  const r = await api.get<{ cents: number; member: boolean; venueName: string | null }>(
    `${route`/memberships/events/${eventId}/price`}?entry=${cents}`,
    { auth: "required" },
  );
  return r.ok ? memberPriceLine(r.data, cents) : null;
}

// ---------------------------------------------------------------------------
// Privacy and Terms.

export type LegalPage = "privacy" | "terms";
export const LEGAL_LINKS: readonly { label: string; page: LegalPage }[] = [
  { label: "Privacy", page: "privacy" },
  { label: "Terms", page: "terms" },
];

/**
 * The web page on Runout's web site (lib/links.ts WEB_ORIGIN: the set web address, else this
 * build's own site), not the claimed link host. `origin` is there for tests.
 */
export const legalUrl = (page: LegalPage, origin: string = WEB_ORIGIN) => webUrl(`/${page}`, origin);

/** Opens a legal page with the screen's in-app browser. */
export const openLegalPage = (page: LegalPage, open: (url: string) => Promise<void>) => open(legalUrl(page));

/** The part of expo-web-browser the opener uses (passed in so tests run without a phone). */
export interface InAppBrowser {
  openBrowserAsync(url: string, options?: { dismissButtonStyle?: "done" | "close" | "cancel"; showTitle?: boolean }): Promise<unknown>;
}

/**
 * The screen's page opener. A phone opens the page in a browser sheet inside the app
 * (expo-web-browser), with a Close button back to the form. If the phone has no browser that
 * can show one (some Android phones), the page opens in the phone's browser instead. The web
 * build opens a new tab.
 */
export function legalPageOpener(
  platform: string,
  deps: { browser: InAppBrowser; newTab: (url: string) => void; outside: (url: string) => Promise<unknown> },
): (url: string) => Promise<void> {
  if (platform === "web") return async (url) => deps.newTab(url);
  return async (url) => {
    try {
      await deps.browser.openBrowserAsync(url, { dismissButtonStyle: "close", showTitle: true });
    } catch {
      await deps.outside(url);
    }
  };
}
