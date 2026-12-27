// The HTTP entry point for /api/v1: routing, the director key, body limits,
// input schemas, error mapping and the request log. Framework-free: it takes a
// web Request and answers a web Response, so Next.js mounts it in one short
// file and tests call it directly.

import { randomUUID } from "node:crypto";
import { parseDirectorKey } from "@runout/domain/access";
import { MAX_SAVE_BYTES } from "@runout/domain/save";
import { CAP_MESSAGE, MAX_SIGNUP_BYTES, OPEN_MESSAGE, STATUS_MESSAGE } from "@runout/domain/signup";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import {
  ERROR_STATUS,
  EntryId,
  EventId,
  RegistrationId,
  RegistrationStatusBody,
  SignupDetailsBody,
  TeamRequestDetailsBody,
  REV_CACHE_CONTROL,
  EVENT_HALL_CACHE_CONTROL,
  type EventHallReply,
  SAVE_ID_HEADER,
  SaveEventBody,
  SaveId,
  SignupBody,
  SignupSettingsBody,
  type ApiError,
  type ClaimCodeReply,
  type ClaimUndoReply,
  type ErrorCode,
  type EventRevReply,
  type LoadEventReply,
  type SignupAdminReply,
  type SignupDetailsReply,
  type TeamRequestDetailsReply,
  type SignupReply,
  type SignupSettingsReply,
  type SignupSummary,
} from "../contract.ts";
import { loadEvent } from "./load-event.ts";
import {
  blockedRefusal,
  callerOf,
  check,
  claimCodeLimits,
  keyBlock,
  correctionLimits,
  keyBlockBucket,
  overLimit,
  pastWrongKeyLimit,
  saveLimits,
  signupLimits,
  startsBlock,
  wrongKeyCounter,
  type LimitsConfig,
  type RateLimited,
} from "./limits.ts";
import { WRONG_KEY_BLOCK_MS } from "./limit-numbers.ts";
import { revMemo, type RevMemo } from "./rev-memo.ts";
import { hashBody, saveEvent } from "./save-event.ts";
import { presentedHash } from "./device-keys.ts";
import { signUp, signupSummary, type SignupOutcome } from "./signup.ts";
import { editSignupDetails, editTeamRequestDetails, issueClaimCode, loadSignups, setRegistrationStatus, setSignupSettings, undoClaim } from "./signup-admin.ts";
import type { Notifier } from "./push-triggers.ts";

/** One line per request. Never a key, a name, a phone or a body. */
export type RequestLog = { method: string; route: string; status: number; ms: number; requestId: string; eventId: string | null };

/**
 * What a failed request reports for the error monitor: a fixed kind and the
 * error's code (a Postgres or driver code such as 57P01, or "" for a bug),
 * never its message, which may quote stored data, and never its class name,
 * which minifying turns into a single letter.
 */
export type ErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type Deps = {
  /** Null when the server has no database here (RUNOUT_DATABASE_URL unset): every route answers use-legacy. */
  store: Store | null;
  /**
   * The request limits' secret (RUNOUT_LIMITS_SECRET). Null when it is not
   * set: every route answers use-legacy, so the server path is never open
   * without its limits.
   */
  limits: LimitsConfig | null;
  /** The clock, in milliseconds since the epoch. Tests pass their own. */
  now?: () => number;
  log?: (line: RequestLog) => void;
  report?: (error: ErrorReport) => void;
  requestId?: () => string;
  /** Push notifications after a change commits (PH8). Null or missing: none sent. */
  notify?: Notifier | null;
  /** Runs work after the answer is sent (Next's after()). Missing: started unawaited, errors reported. */
  defer?: (work: () => Promise<void>) => void;
};

type RouteName =
  | "PUT /api/v1/events/:id"
  | "GET /api/v1/events/:id"
  | "GET /api/v1/events/:id/rev"
  | "GET /api/v1/events/:id/hall"
  | "GET /api/v1/events/:id/signup"
  | "POST /api/v1/events/:id/signups"
  | "GET /api/v1/events/:id/signups"
  | "PUT /api/v1/events/:id/signup-settings"
  | "PATCH /api/v1/events/:id/signups/:registrationId"
  | "PUT /api/v1/events/:id/signups/:registrationId/details"
  | "PUT /api/v1/events/:id/team-requests/:requestId/details"
  | "POST /api/v1/events/:id/players/:entryId/claim-code"
  | "DELETE /api/v1/events/:id/players/:entryId/account";

/** The routes, by method and the path after the event id. */
const ROUTES: { method: string; rest: string; name: RouteName }[] = [
  { method: "PUT", rest: "", name: "PUT /api/v1/events/:id" },
  { method: "GET", rest: "", name: "GET /api/v1/events/:id" },
  { method: "GET", rest: "/rev", name: "GET /api/v1/events/:id/rev" },
  { method: "GET", rest: "/hall", name: "GET /api/v1/events/:id/hall" },
  { method: "GET", rest: "/signup", name: "GET /api/v1/events/:id/signup" },
  { method: "POST", rest: "/signups", name: "POST /api/v1/events/:id/signups" },
  { method: "GET", rest: "/signups", name: "GET /api/v1/events/:id/signups" },
  { method: "PUT", rest: "/signup-settings", name: "PUT /api/v1/events/:id/signup-settings" },
  { method: "PATCH", rest: "/signups/:registrationId", name: "PATCH /api/v1/events/:id/signups/:registrationId" },
  { method: "PUT", rest: "/signups/:registrationId/details", name: "PUT /api/v1/events/:id/signups/:registrationId/details" },
  { method: "PUT", rest: "/team-requests/:requestId/details", name: "PUT /api/v1/events/:id/team-requests/:requestId/details" },
  { method: "POST", rest: "/players/:entryId/claim-code", name: "POST /api/v1/events/:id/players/:entryId/claim-code" },
  { method: "DELETE", rest: "/players/:entryId/account", name: "DELETE /api/v1/events/:id/players/:entryId/account" },
];
const EVENT_PATH =
  /^\/api\/v1\/events\/([^/]+)(\/rev|\/hall|\/signup|\/signup-settings|\/signups(?:\/([^/]+)(\/details)?)?|\/team-requests\/([^/]+)\/details|\/players\/([^/]+)\/(claim-code|account))?$/;
/** The path after the event id as ROUTES names it: a registration, request or entry id becomes its placeholder. */
const restOf = (match: RegExpExecArray) =>
  match[6] !== undefined
    ? `/players/:entryId/${match[7]}`
    : match[5] !== undefined
    ? "/team-requests/:requestId/details"
    : match[3] === undefined
      ? (match[2] ?? "")
      : match[4] === undefined
        ? "/signups/:registrationId"
        : "/signups/:registrationId/details";

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "no-key": "This needs the event's director key.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That event is too big to save. Nothing was saved.",
  "unsupported-media-type": "A save has to be sent as JSON. Nothing was saved.",
  "use-legacy": "The server cannot save here yet. Save the old way.",
  unavailable: "Could not reach the database. Nothing was saved. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was saved.",
};

/** A load changes nothing, so its messages do not say "Nothing was saved". */
const READ_MESSAGES: Partial<Record<ErrorCode, string>> = {
  "use-legacy": "The server cannot load events here yet. Load the old way.",
  unavailable: "Could not reach the database. Try again in a moment.",
  internal: "Something went wrong on the server.",
};

/** The public sign-up page's routes: a player, not a director, reads these, and nothing is "saved". */
const SIGNUP_MESSAGES: Partial<Record<ErrorCode, string>> = {
  "too-large": "That sign-up is too big. Nobody was signed up.",
  "unsupported-media-type": "A sign-up has to be sent as JSON. Nobody was signed up.",
  "use-legacy": "The server cannot take sign-ups here yet. Sign up the old way.",
  unavailable: "Could not reach the database. Try again in a moment.",
  internal: "Something went wrong on the server.",
};

const SUMMARY_MESSAGES: Partial<Record<ErrorCode, string>> = {
  ...READ_MESSAGES,
  "use-legacy": "The server cannot show sign-ups here yet. Read them the old way.",
};

/** A director's change to sign-ups (slice 4): settings and statuses are changed, not "saved". */
const SIGNUP_ADMIN_MESSAGES: Partial<Record<ErrorCode, string>> = {
  "too-large": "That change is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "The server cannot change sign-ups here yet. Change them the old way.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The messages each route falls back on, over MESSAGES. */
const ROUTE_MESSAGES: Partial<Record<RouteName, Partial<Record<ErrorCode, string>>>> = {
  "GET /api/v1/events/:id": READ_MESSAGES,
  "GET /api/v1/events/:id/rev": READ_MESSAGES,
  "GET /api/v1/events/:id/hall": READ_MESSAGES,
  "GET /api/v1/events/:id/signup": SUMMARY_MESSAGES,
  "POST /api/v1/events/:id/signups": SIGNUP_MESSAGES,
  "GET /api/v1/events/:id/signups": SUMMARY_MESSAGES,
  "PUT /api/v1/events/:id/signup-settings": SIGNUP_ADMIN_MESSAGES,
  "PATCH /api/v1/events/:id/signups/:registrationId": SIGNUP_ADMIN_MESSAGES,
  "PUT /api/v1/events/:id/signups/:registrationId/details": SIGNUP_ADMIN_MESSAGES,
  "PUT /api/v1/events/:id/team-requests/:requestId/details": SIGNUP_ADMIN_MESSAGES,
  "POST /api/v1/events/:id/players/:entryId/claim-code": SIGNUP_ADMIN_MESSAGES,
  "DELETE /api/v1/events/:id/players/:entryId/account": SIGNUP_ADMIN_MESSAGES,
};

/** The most a settings or status change reads, in bytes of request body. Either is well under 100. */
const MAX_SIGNUP_ADMIN_BYTES = 1_024;
/** A team request's correction: up to 20 players' names. 20 names of 60 four-byte characters fit. */
const MAX_TEAM_DETAILS_BYTES = 8_192;

/**
 * Postgres's codes for text it can't store: 22021 (a byte sequence that is not
 * valid in the encoding, such as a NUL in text) and 22P05 (a character that
 * can't be translated, such as \u0000 in jsonb).
 */
const UNSTORABLE_TEXT = new Set(["22021", "22P05"]);
const UNSTORABLE_SIGNUP = "That sign-up has a character that can't be saved. Nobody was signed up.";

/** What a sign-up says when it is not the shape the route takes: the words @runout/api's action has always used. */
const SIGNUP_SHAPE = "A sign-up needs a name, phone, email, Fargo ID, Fargo rating and skill level (blank or null when not given).";





/** The event id from the address, or a 400 naming it. A malformed id is never 404, so a client does not mistake it for "no route". */
function eventId(rawId: string): string {
  const id = EventId.safeParse(rawId);
  if (!id.success) refuse({ code: "invalid", message: "That is not an event id.", fields: [{ path: "id", message: "6 to 16 lower-case letters and digits" }] });
  return id.data;
}

/**
 * What every limited route needs: the store, the clock, the caller (hashed
 * only when first asked for), where errors are reported, and `later`, which
 * hands work for the push notifier (PH8) to run after the answer is sent.
 */
type Context = {
  store: Store;
  now: () => number;
  caller: () => string;
  memo: RevMemo;
  report: (e: unknown) => void;
  later: (work: (notify: Notifier) => Promise<void>) => void;
};

const rateLimited = (refused: RateLimited): never => refuse({ code: "rate-limited", message: refused.message, retryAfter: refused.retryAfter });

/**
 * Before a director route reads the event: the end of this caller's block on
 * this event (too many wrong keys), or null. The block does not stop the
 * right key: everyone at a venue shares one address and event ids are public,
 * so a block that refused the right key would let anyone on the venue's wifi
 * hold the director's saves off. Keys are 144 random bits, so guessing is
 * hopeless anyway; the block only makes a noisy caller's wrong keys cheaper
 * (wrongKeyAnswer). Also deletes a few ended counter rows (the clean-up rides
 * on this check).
 */
async function blockOn(ctx: Context, id: string): Promise<Date | null> {
  const { blockedUntil } = await ctx.store.limit(check(ctx.now(), [], [keyBlockBucket(id, ctx.caller())]));
  return blockedUntil;
}

/**
 * Counts a wrong key from this caller for this event and returns its count,
 * or null when the count could not be made. The one that reaches the limit
 * (the 10th) writes the block. The key was already found wrong, so a database
 * that fails here does not change the answer: the error is reported and the
 * caller still gets its 403 (that one wrong key goes uncounted). A block that
 * fails to be written is reported too; the count still decides this answer.
 */
async function countWrongKey(ctx: Context, id: string, now: number): Promise<number | null> {
  let count: number;
  try {
    [count] = (await ctx.store.limit(check(now, [wrongKeyCounter(id, ctx.caller(), now)], []))).counts;
  } catch (e) {
    ctx.report(e);
    return null;
  }
  if (startsBlock(count)) {
    try {
      await ctx.store.limit(check(now, [keyBlock(id, ctx.caller(), now)], []));
    } catch (e) {
      ctx.report(e);
    }
  }
  return count;
}

/**
 * The answer to a wrong key (or an unknown id on a load). During a block:
 * 429 with Retry-After, nothing counted. Otherwise the wrong key is counted,
 * and its own count decides: up to the limit (the 10th included) `failure`
 * (403 wrong-key); past it, 429 as in a block, from now until the block ends.
 * The count, not the block check at the start of the request, decides,
 * because many wrong keys sent at once all pass that check before the 10th
 * one's block is written. A count that failed keeps the 403.
 */
async function wrongKeyAnswer(ctx: Context, id: string, blockedUntil: Date | null, saving: boolean, failure: Failure): Promise<never> {
  if (blockedUntil) rateLimited(blockedRefusal(blockedUntil, ctx.now(), saving));
  const now = ctx.now();
  const count = await countWrongKey(ctx, id, now);
  if (count !== null && pastWrongKeyLimit(count)) rateLimited(blockedRefusal(new Date(now + WRONG_KEY_BLOCK_MS), now, saving));
  return refuse(failure);
}

async function save(request: Request, rawId: string, ctx: Context) {
  const id = eventId(rawId);
  // The key is checked before anything is read or looked up (#156).
  const key = parseDirectorKey(request.headers.get("authorization"));
  if (!key) refuse({ code: "no-key" });
  const saveIdHeader = request.headers.get(SAVE_ID_HEADER);
  const saveId = saveIdHeader === null ? null : SaveId.safeParse(saveIdHeader);
  if (saveId && !saveId.success) refuse({ code: "invalid", message: "The save id is not valid.", fields: [{ path: "Idempotency-Key", message: "8 to 100 letters, digits, - or _" }] });

  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });

  const text = await readLimited(request, MAX_SAVE_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was saved.", fields: [{ path: "", message: "not JSON" }] });
  }
  const body = SaveEventBody.safeParse(json);
  if (!body.success) refuse({ code: "invalid", message: "The save is not in the expected shape. Nothing was saved.", fields: issues(body.error) });

  const blockedUntil = await blockOn(ctx, id);
  const now = ctx.now();
  // A wrong key is answered from the save's unlocked read (beforeLock in
  // save-event.ts), during a block too: one indexed read, no lock, no write.
  const outcome = await saveEvent(ctx.store, {
    id,
    key,
    keyHash: await presentedHash(ctx.store, key, { event: id }),
    body: body.data,
    saveId: saveId?.success ? saveId.data : null,
    bodyHash: hashBody(text),
    limits: { limits: (creating) => saveLimits(id, ctx.caller(), now, creating), judge: (limits, counts) => overLimit(limits, counts, now) },
  });
  if (outcome.ok) {
    ctx.memo.forget(id);
    // The save has committed: a match newly on a table calls its players (PH8), after the answer.
    const event = body.data.event;
    ctx.later((notify) => notify.saved(id, event));
    return { rev: outcome.rev };
  }
  if (outcome.code === "rate-limited") return rateLimited(outcome);
  const failure: Failure = { code: outcome.code, message: outcome.message, rev: outcome.rev, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] };
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, failure);
  return refuse(failure);
}

async function load(request: Request, rawId: string, ctx: Context): Promise<LoadEventReply> {
  const id = eventId(rawId);
  // As for a save: no usable key ends the request before any database call.
  const key = parseDirectorKey(request.headers.get("authorization"));
  if (!key) refuse({ code: "no-key" });
  const blockedUntil = await blockOn(ctx, id);
  // The key hash alone is read first (loadEvent), during a block too: a wrong key reads neither copy.
  const outcome = await loadEvent(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }) });
  if (!outcome.ok) return wrongKeyAnswer(ctx, id, blockedUntil, false, { code: outcome.code, message: outcome.message });
  return outcome.reply;
}

/**
 * The public summary of an event's sign-ups, for anyone: what signup_info
 * answers, null when the event takes no sign-ups (never 404, which a client
 * would take for "no such route"). Names only. Not limited, as signup_info is
 * not: it is a read the page makes every 8 seconds, and a per-caller counter
 * would turn each into a database write.
 */
async function summary(rawId: string, ctx: Context): Promise<SignupSummary | null> {
  return signupSummary(ctx.store, eventId(rawId));
}

/**
 * A player signs up. Open to anyone with the link, so no key: the input is
 * checked here (checkSignup, the same rule the form uses), the request limits
 * count the caller, and the rule decides under the event's lock (signup.ts).
 */
async function signup(request: Request, rawId: string, ctx: Context): Promise<SignupReply> {
  const id = eventId(rawId);
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_SIGNUP_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nobody was signed up.", fields: [{ path: "", message: "not JSON" }] });
  }
  const body = SignupBody.safeParse(json);
  if (!body.success) refuse({ code: "invalid", message: SIGNUP_SHAPE, fields: issues(body.error) });
  const now = ctx.now();
  const limits = signupLimits(id, ctx.caller(), now);
  let outcome: SignupOutcome;
  try {
    outcome = await signUp(ctx.store, { id, player: body.data, limits: { check: check(now, limits, []), judge: (counts) => overLimit(limits, counts, now) } });
  } catch (e) {
    // Defence in depth: checkSignup refuses control and hidden characters, so
    // text Postgres can't store should never get this far. If some does, it is
    // the caller's input, not a server fault: a 400 rather than a 500 and an
    // error report per request (the transaction, and the caller's count with
    // it, is rolled back either way).
    if (UNSTORABLE_TEXT.has(codeOf(e))) refuse({ code: "invalid", message: UNSTORABLE_SIGNUP, fields: [{ path: "", message: UNSTORABLE_SIGNUP }] });
    throw e;
  }
  if (outcome.ok) return outcome.reply;
  if (outcome.code === "rate-limited") return rateLimited(outcome);
  if (outcome.code === "invalid") return refuse({ code: "invalid", message: outcome.message, fields: outcome.problems.map((message) => ({ path: "", message })) });
  return refuse({ code: "refused", message: outcome.message });
}

/** The director key from the Authorization header, or a 401 before any database call (#156). */
function directorKey(request: Request) {
  const key = parseDirectorKey(request.headers.get("authorization"));
  if (!key) refuse({ code: "no-key" });
  return key;
}

/** A small JSON body for a director's change, parsed with `schema`, or a 400 whose message `explain` picks from the failed paths. */
async function changeBody<T>(
  request: Request,
  schema: { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } },
  explain: (paths: string[]) => string,
  maxBytes = MAX_SIGNUP_ADMIN_BYTES,
): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, maxBytes);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was changed.", fields: [{ path: "", message: "not JSON" }] });
  }
  const body = schema.safeParse(json);
  if (!body.success) {
    const fields = issues(body.error);
    refuse({ code: "invalid", message: explain(fields.map((f) => f.path)), fields });
  }
  return body.data;
}

/**
 * The director's list of sign-ups (load_registrations): every sign-up with
 * its phone, email and Fargo ID. Only with the event's key; the wrong key is
 * limited as on every director route. The answer, like every answer here, is
 * no-store, and its contents never reach the request log or the error report.
 */
async function signupList(request: Request, rawId: string, ctx: Context): Promise<SignupAdminReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const blockedUntil = await blockOn(ctx, id);
  const outcome = await loadSignups(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }) });
  if (!outcome.ok) return wrongKeyAnswer(ctx, id, blockedUntil, false, { code: outcome.code, message: outcome.message });
  return outcome.reply;
}

/** After a sign-up change committed: the sign-ups it let off the waiting list hear so (PH8), after the answer. */
function promotedLater(ctx: Context, id: string, promoted: string[]) {
  if (promoted.length > 0) ctx.later((notify) => notify.promoted(id, promoted));
}

/** Opens or closes sign-ups and sets the spots (set_signup). Refused for a team event. */
async function signupSettings(request: Request, rawId: string, ctx: Context): Promise<SignupSettingsReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const settings = await changeBody(request, SignupSettingsBody, (paths) =>
    paths.includes("cap") ? CAP_MESSAGE : paths.includes("open") ? OPEN_MESSAGE : "Sign-up settings are whether they are open and the spots, nothing else.",
  );
  const blockedUntil = await blockOn(ctx, id);
  const outcome = await setSignupSettings(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), settings });
  if (outcome.ok) {
    promotedLater(ctx, id, outcome.promoted);
    return outcome.reply;
  }
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, { code: outcome.code, message: outcome.message });
  return refuse({ code: "refused", message: outcome.message });
}

/**
 * Confirms, waitlists or removes one sign-up (set_registration_status). An
 * id that is not this event's sign-up (malformed ones included) is 404 with
 * `fields` naming registrationId, so a client never mistakes it for "no such
 * route", and only after the key has passed.
 */
async function registrationStatus(request: Request, rawId: string, rawRegistrationId: string, ctx: Context): Promise<null> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const noSuchSignup = (message: string): Failure => ({ code: "not-found", message, fields: [{ path: "registrationId", message }] });
  const { status } = await changeBody(request, RegistrationStatusBody, () => STATUS_MESSAGE);
  // A malformed id is not refused here: the key is checked first, so a wrong key is 403 (and counted by the
  // wrong-key limit) whatever id it names, and only the director learns that no such sign-up exists.
  const parsed = RegistrationId.safeParse(rawRegistrationId);
  const registrationId = parsed.success ? parsed.data.toLowerCase() : null;
  const blockedUntil = await blockOn(ctx, id);
  const outcome = await setRegistrationStatus(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), registrationId, status });
  if (outcome.ok) {
    promotedLater(ctx, id, outcome.promoted);
    return null;
  }
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, { code: outcome.code, message: outcome.message });
  if (outcome.code === "refused") return refuse({ code: "refused", message: outcome.message });
  return refuse(noSuchSignup(outcome.message));
}

/** The right key's limit on corrections of this event (both correction routes share it), judged at the request's time. */
function correctionsOf(ctx: Context, id: string) {
  const now = ctx.now();
  const limits = correctionLimits(id, now);
  return { limits, judge: (counts: number[]) => overLimit(limits, counts, now) };
}

/** What a correction says when it is not the shape the route takes. */
const DETAILS_SHAPE = "A correction is the sign-up's name, phone and email (blank when none), nothing else.";
const UNSTORABLE_DETAILS = "That correction has a character that can't be saved. Nothing was changed.";

/**
 * Corrects one sign-up's name, phone and email (0230). As for a status
 * change: the key is checked before the id, then the details are checked
 * with the sign-up form's rule, and a 400 lists each problem. The right key's
 * calls are limited per event (correctionLimits), so a key holder can't
 * probe phones by correcting a row again and again. The answer names only
 * the fields that changed, the same whatever phone was typed; the details themselves never reach the
 * request log or the error report (a refusal's message never repeats them).
 */
async function signupDetails(request: Request, rawId: string, rawRegistrationId: string, ctx: Context): Promise<SignupDetailsReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const noSuchSignup = (message: string): Failure => ({ code: "not-found", message, fields: [{ path: "registrationId", message }] });
  const details = await changeBody(request, SignupDetailsBody, () => DETAILS_SHAPE);
  const parsed = RegistrationId.safeParse(rawRegistrationId);
  const registrationId = parsed.success ? parsed.data.toLowerCase() : null;
  const blockedUntil = await blockOn(ctx, id);
  let outcome;
  try {
    outcome = await editSignupDetails(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), registrationId, details, limits: correctionsOf(ctx, id) });
  } catch (e) {
    // As for a sign-up: text Postgres can't store is the caller's input, not a server fault.
    if (UNSTORABLE_TEXT.has(codeOf(e))) refuse({ code: "invalid", message: UNSTORABLE_DETAILS, fields: [{ path: "", message: UNSTORABLE_DETAILS }] });
    throw e;
  }
  if (outcome.ok) return outcome.reply;
  if (outcome.code === "rate-limited") return rateLimited(outcome);
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, { code: outcome.code, message: outcome.message });
  if (outcome.code === "invalid") return refuse({ code: "invalid", message: outcome.message, fields: outcome.problems.map((message) => ({ path: "", message })) });
  if (outcome.code === "refused") return refuse({ code: "refused", message: outcome.message });
  return refuse(noSuchSignup(outcome.message));
}

/** What a team request's correction says when it is not the shape the route takes. */
const TEAM_DETAILS_SHAPE =
  "A team request's correction is its team name, captain's name, phone and email (blank when none) and each player's name and skill level, nothing else.";

/**
 * Corrects one team request's details (0230's server_team_request_edit), as
 * a sign-up's correction is: the key before the id, wrong keys counted
 * toward the director routes' limit, then the form's checks, then the
 * database's. A refusal names no detail it was sent.
 */
async function teamRequestDetails(request: Request, rawId: string, rawRequestId: string, ctx: Context): Promise<TeamRequestDetailsReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const noSuchRequest = (message: string): Failure => ({ code: "not-found", message, fields: [{ path: "requestId", message }] });
  const team = await changeBody(request, TeamRequestDetailsBody, () => TEAM_DETAILS_SHAPE, MAX_TEAM_DETAILS_BYTES);
  const parsed = RegistrationId.safeParse(rawRequestId);
  const requestId = parsed.success ? parsed.data.toLowerCase() : null;
  const blockedUntil = await blockOn(ctx, id);
  let outcome;
  try {
    outcome = await editTeamRequestDetails(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), requestId, team, limits: correctionsOf(ctx, id) });
  } catch (e) {
    if (UNSTORABLE_TEXT.has(codeOf(e))) refuse({ code: "invalid", message: UNSTORABLE_DETAILS, fields: [{ path: "", message: UNSTORABLE_DETAILS }] });
    throw e;
  }
  if (outcome.ok) return outcome.reply;
  if (outcome.code === "rate-limited") return rateLimited(outcome);
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, { code: outcome.code, message: outcome.message });
  if (outcome.code === "invalid") return refuse({ code: "invalid", message: outcome.message, fields: outcome.problems.map((message) => ({ path: "", message })) });
  if (outcome.code === "refused") return refuse({ code: "refused", message: outcome.message });
  return refuse(noSuchRequest(outcome.message));
}

/** The right key's limit on claim codes made and links removed for this event (decision 0046), judged at the request's time. */
function claimCodesOf(ctx: Context, id: string) {
  const now = ctx.now();
  const limits = claimCodeLimits(id, now);
  return { limits, judge: (counts: number[]) => overLimit(limits, counts, now) };
}

/** The answer to a claim code route's outcome that isn't ok: the same steps as a correction's. */
async function claimRefusal(
  ctx: Context,
  id: string,
  blockedUntil: Date | null,
  outcome: { code: "wrong-key" | "rate-limited" | "not-found" | "refused"; message: string; retryAfter?: number },
): Promise<never> {
  if (outcome.code === "rate-limited") return rateLimited({ message: outcome.message, retryAfter: outcome.retryAfter ?? 60 });
  if (outcome.code === "wrong-key") return wrongKeyAnswer(ctx, id, blockedUntil, true, { code: outcome.code, message: outcome.message });
  if (outcome.code === "refused") return refuse({ code: "refused", message: outcome.message });
  return refuse({ code: "not-found", message: outcome.message, fields: [{ path: "entryId", message: outcome.message }] });
}

/** A player's id in the event's list, or null when it can't be one (answered after the key, as not saved). */
const entryIdOf = (raw: string) => {
  const parsed = EntryId.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

/**
 * A one-time claim code for one typed-in walk-in (decision 0046). No body.
 * The key is checked before the entry; wrong keys count toward the director
 * routes' limit, the right key's codes toward the event's claim code limit.
 * The code is in the answer only: never in the request log or an error report.
 */
async function claimCode(request: Request, rawId: string, rawEntryId: string, ctx: Context): Promise<ClaimCodeReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const entryId = entryIdOf(rawEntryId);
  const blockedUntil = await blockOn(ctx, id);
  const outcome = await issueClaimCode(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), entryId, limits: claimCodesOf(ctx, id) });
  if (outcome.ok) return outcome.reply;
  return claimRefusal(ctx, id, blockedUntil, outcome);
}

/** Removes any account link from one typed-in walk-in (decision 0046), as claimCode checks. */
async function claimUndo(request: Request, rawId: string, rawEntryId: string, ctx: Context): Promise<ClaimUndoReply> {
  const id = eventId(rawId);
  const key = directorKey(request);
  const entryId = entryIdOf(rawEntryId);
  const blockedUntil = await blockOn(ctx, id);
  const outcome = await undoClaim(ctx.store, { id, key, keyHash: await presentedHash(ctx.store, key, { event: id }), entryId, limits: claimCodesOf(ctx, id) });
  if (outcome.ok) return outcome.reply;
  return claimRefusal(ctx, id, blockedUntil, outcome);
}

/**
 * The revision alone, for anyone: it is the number the public key can read
 * from tournaments today, and this answer may be cached at the edge, where no
 * key could be checked. Any Authorization header is ignored.
 */
async function rev(request: Request, rawId: string, ctx: Context): Promise<EventRevReply> {
  // The edge caches by the full address, so a query string would skip its
  // copy. The app never sends one, and any query string that reaches here is
  // refused before any database call (no-store, like every refusal). Next.js
  // drops an empty query before the handler sees it, though: "/rev?",
  // "/rev?&" and "/rev?&&" arrive as the plain address and are answered, even
  // if the edge keys its cache on them as different addresses (#213). Their
  // database reads are bounded anyway: each server instance reuses an event's
  // revision for a second and shares a running read (rev-memo.ts), so the
  // number of reads does not depend on the address.
  if (request.url.split("#")[0].includes("?")) {
    refuse({ code: "invalid", message: "The revision address takes no query string.", fields: [{ path: "query", message: "none allowed" }] });
  }
  return { rev: await ctx.memo.read(eventId(rawId), ctx.now) };
}


/**
 * Where the event is played, for anyone (0247): its listed hall page's id, name
 * and street address, or null. Like /rev, the answer may sit in the edge cache,
 * so any Authorization header is ignored and a query string is refused before
 * any database call. Not limited, for the same reason as the sign-up summary:
 * the pages read it as they open, and the edge answers most of them. Each field
 * is copied one by one, so nothing else read can slip into the answer.
 */
async function hall(request: Request, rawId: string, ctx: Context): Promise<EventHallReply> {
  if (request.url.split("#")[0].includes("?")) {
    refuse({ code: "invalid", message: "The hall address takes no query string.", fields: [{ path: "query", message: "none allowed" }] });
  }
  const row = (await ctx.store.readEventHall?.(eventId(rawId))) ?? null;
  return { hall: row ? { id: row.id, name: row.name, addressLine: row.addressLine, city: row.city, region: row.region } : null };
}

/** One memo per store, so per server instance in production and per test database in tests. */
const memos = new WeakMap<Store, RevMemo>();
const memoFor = (store: Store) => {
  let memo = memos.get(store);
  if (!memo) memos.set(store, (memo = revMemo(store)));
  return memo;
};

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const match = EVENT_PATH.exec(path);
  const found = match ? ROUTES.find((r) => r.method === request.method && r.rest === restOf(match)) : undefined;
  const route = found?.name ?? `${request.method} unknown`;
  // The event id only: never a registration id, which names one player's sign-up.
  const loggedId = match && EventId.safeParse(match[1]).success ? match[1] : null;
  const messages = { ...MESSAGES, ...(found ? ROUTE_MESSAGES[found.name] : request.method === "GET" ? READ_MESSAGES : {}) };

  /** Reports an error that is not a refusal: its kind and code only (ErrorReport). */
  const report = (e: unknown) => {
    deps.report?.({ requestId, route, kind: e instanceof StoreUnavailable ? "unavailable" : "internal", code: codeOf(e) });
  };

  /**
   * Push work after a change committed (PH8). Never awaited on the answer's
   * path and never thrown: with `defer` (Next's after()) it runs once the
   * answer is sent; without it, it is started and left to run. Either way a
   * failure is only reported, so a push can't change what the caller is told.
   */
  const later = (work: (notify: Notifier) => Promise<void>) => {
    const notify = deps.notify;
    if (!notify) return;
    const run = async () => {
      try {
        await work(notify);
      } catch (e) {
        report(e);
      }
    };
    try {
      if (deps.defer) deps.defer(run);
      else void run();
    } catch (e) {
      report(e);
    }
  };

  let status: number;
  let body: unknown;
  let cacheControl: string | undefined;
  let retryAfter: number | undefined;
  try {
    if (!found || !match) refuse({ code: "not-found" });
    // No database, or no secret for the limits: the server path stays off and the app uses the old one.
    if (!deps.store || !deps.limits) refuse({ code: "use-legacy" });
    const { store, limits } = deps;
    let caller: string | undefined;
    const ctx: Context = {
      store,
      now: deps.now ?? Date.now,
      caller: () => (caller ??= callerOf(request.headers, limits.secret)),
      memo: memoFor(store),
      report,
      later,
    };
    if (found.name === "PUT /api/v1/events/:id") body = { data: await save(request, match[1], ctx) };
    else if (found.name === "GET /api/v1/events/:id") body = { data: await load(request, match[1], ctx) };
    else if (found.name === "GET /api/v1/events/:id/signup") body = { data: await summary(match[1], ctx) };
    else if (found.name === "GET /api/v1/events/:id/hall") {
      body = { data: await hall(request, match[1], ctx) };
      cacheControl = EVENT_HALL_CACHE_CONTROL;
    }
    else if (found.name === "POST /api/v1/events/:id/signups") body = { data: await signup(request, match[1], ctx) };
    else if (found.name === "GET /api/v1/events/:id/signups") body = { data: await signupList(request, match[1], ctx) };
    else if (found.name === "PUT /api/v1/events/:id/signup-settings") body = { data: await signupSettings(request, match[1], ctx) };
    else if (found.name === "PATCH /api/v1/events/:id/signups/:registrationId") body = { data: await registrationStatus(request, match[1], match[3], ctx) };
    else if (found.name === "PUT /api/v1/events/:id/signups/:registrationId/details") body = { data: await signupDetails(request, match[1], match[3], ctx) };
    else if (found.name === "PUT /api/v1/events/:id/team-requests/:requestId/details") body = { data: await teamRequestDetails(request, match[1], match[5], ctx) };
    else if (found.name === "POST /api/v1/events/:id/players/:entryId/claim-code") body = { data: await claimCode(request, match[1], match[6], ctx) };
    else if (found.name === "DELETE /api/v1/events/:id/players/:entryId/account") body = { data: await claimUndo(request, match[1], match[6], ctx) };
    else {
      body = { data: await rev(request, match[1], ctx) };
      cacheControl = REV_CACHE_CONTROL;
    }
    status = 200;
  } catch (e) {
    const failure: Failure =
      e instanceof Refused ? e.failure : e instanceof StoreUnavailable ? { code: "unavailable" } : { code: "internal" };
    if (!(e instanceof Refused)) report(e);
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? messages[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
      ...(failure.rev === undefined ? {} : { rev: failure.rev }),
    };
    body = { error };
  }
  deps.log?.({ method: request.method, route, status, ms: Date.now() - started, requestId, eventId: loggedId });
  return reply(status, body, requestId, cacheControl, retryAfter);
}
