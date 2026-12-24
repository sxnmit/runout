// The phone app's push token routes (PH8, "Get called to my table"):
//   POST   /api/v1/events/:id/signups/push-token  { code, token }  saves this phone's token
//   DELETE /api/v1/events/:id/signups/push-token  { code }         forgets it
// for the sign-up whose private code is `code`. The code is the proof that the
// caller holds the sign-up (as for cancel_signup); it is never stored with the
// token (0200_push_tokens.sql). Framework-free, like handle.ts, whose steps it
// follows in the same order:
//   1. the route (404 for any other method);
//   2. the server path is on (503 use-legacy without the database, the
//      limits' secret, or the push store, which route.ts builds only when
//      RUNOUT_PUSH is "on"); a POST also needs the token switch
//      (PUSH_TOKENS_ENABLED=true, tokensOn below), or it is 503 use-legacy
//      too and nothing is read or stored. DELETE never needs it: forgetting
//      a token is always allowed;
//   3. the event id from the address (400);
//   4. the body: JSON (415), size (413), shape (400);
//   5. the caller's request limits (429);
//   6. the push store (404 not-found, fields "code", when the code matches no
//      live sign-up of this event).
// route.ts asks isPushTokenPath before handle(): handle.ts's EVENT_PATH would
// read "/signups/push-token" as a registration id and answer 404.
//
// The request log line has the shape handle.ts's has (method, route, status,
// ms, requestId, eventId) and an error report holds its kind and code only:
// never a code, a token, a registration id or a body.

import { randomUUID } from "node:crypto";
import { StoreUnavailable, type Store } from "@runout/db/server";
import type { PushStore } from "@runout/db/push";
import { ERROR_STATUS, EventId, type ApiError, type ErrorCode } from "../contract.ts";
import { PUSH_TOKEN_PATH, PushTokenBody, PushTokenDeleteBody, type PushTokenDeleteReply, type PushTokenReply } from "../push-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, windowAt, type Limit, type LimitsConfig } from "./limits.ts";
import { DAY_MS, MINUTE_MS } from "./limit-numbers.ts";
import type { ErrorReport, RequestLog } from "./handle.ts";

export type PushTokenDeps = {
  /** For the request limits (store.limit). Null: 503 use-legacy. */
  store: Store | null;
  /** Null when push is off (RUNOUT_PUSH unset) or the database has no 0200: 503 use-legacy. */
  push: PushStore | null;
  limits: LimitsConfig | null;
  /**
   * Whether a POST may store a token (PUSH_TOKENS_ENABLED is "true", pushTokensOn in
   * push-send.ts). Off unless set: Sunny hasn't said yet how long a phone's token may be
   * kept (Waiting page F-3), so by default the route stores nothing and answers 503
   * use-legacy, which the phone reads as "not available yet". DELETE works either way.
   */
  tokensOn?: boolean;
  now?: () => number;
  log?: (line: RequestLog) => void;
  report?: (error: ErrorReport) => void;
  requestId?: () => string;
};

type PushTokenRoute = "POST /api/v1/events/:id/signups/push-token" | "DELETE /api/v1/events/:id/signups/push-token";

/**
 * Token calls one caller may send for one event in a minute. A phone sends one
 * after signing up and maybe one more when its token changes; a venue's wifi
 * is one caller, so this leaves room for a room full of phones signing up at
 * once (a small decision, docs/decisions: push tokens).
 */
export const PUSH_TOKEN_PER_MINUTE = 20;
/** Token calls one caller may send across all events in a day. */
export const PUSH_TOKEN_PER_DAY = 200;

/** The most a token call reads, in bytes of body. A code and a token are well under 300. */
const MAX_PUSH_TOKEN_BYTES = 1_024;

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "This has to be sent as JSON. Nothing was changed.",
  "use-legacy": "Notifications aren't available here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

const NO_SUCH_SIGNUP = "That sign-up link doesn't match a sign-up for this event.";
const SHAPE = "A push token call takes the sign-up's code and, to save, the phone's Expo push token, nothing else.";

/** Whether this path is the push-token route (PUSH_TOKEN_PATH). Checked in route.ts BEFORE handle(). */
export function isPushTokenPath(path: string): boolean {
  return PUSH_TOKEN_PATH.test(path.replace(/\/+$/, ""));
}

const LIMIT_MESSAGE = (wait: string) => `Too many notification requests came from this network. Nothing was changed. Try again ${wait}.`;

/** The limits a token call counts against: 20 per minute per caller per event, 200 per day per caller. */
export function pushTokenLimits(eventId: string, caller: string, now: number): Limit[] {
  return [
    { bucket: `push-token:${eventId}:${caller}`, ...windowAt(now, MINUTE_MS), max: PUSH_TOKEN_PER_MINUTE, message: LIMIT_MESSAGE },
    { bucket: `push-token-day:${caller}`, ...windowAt(now, DAY_MS), max: PUSH_TOKEN_PER_DAY, message: LIMIT_MESSAGE },
  ];
}

/** The JSON body, parsed with `schema`, or 415, 413 or 400. */
async function bodyOf<T>(
  request: Request,
  schema: { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } },
): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_PUSH_TOKEN_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was changed.", fields: [{ path: "", message: "not JSON" }] });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) refuse({ code: "invalid", message: SHAPE, fields: issues(parsed.error) });
  return parsed.data;
}

/** POST saves, DELETE forgets; any other method 404 not-found, like handle.ts. */
export async function handlePushToken(request: Request, deps: PushTokenDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const match = PUSH_TOKEN_PATH.exec(path);
  const name: PushTokenRoute | null =
    match && request.method === "POST"
      ? "POST /api/v1/events/:id/signups/push-token"
      : match && request.method === "DELETE"
        ? "DELETE /api/v1/events/:id/signups/push-token"
        : null;
  const route = name ?? `${request.method} unknown`;
  const rawId = match?.[1] ?? "";
  const loggedId = EventId.safeParse(rawId).success ? rawId : null;

  let status: number;
  let body: unknown;
  let retryAfter: number | undefined;
  try {
    if (!name) refuse({ code: "not-found" });
    if (!deps.store || !deps.limits || !deps.push) refuse({ code: "use-legacy" });
    const saving = name === "POST /api/v1/events/:id/signups/push-token";
    // The token switch: before the body is read or any limit counted, so an off server stores nothing and writes nothing.
    if (saving && deps.tokensOn !== true) refuse({ code: "use-legacy" });
    const { store, limits, push } = deps;
    const id = EventId.safeParse(rawId);
    if (!id.success) refuse({ code: "invalid", message: "That is not an event id.", fields: [{ path: "id", message: "6 to 16 lower-case letters and digits" }] });
    const eventId = id.data;
    const input = saving ? await bodyOf(request, PushTokenBody) : { ...(await bodyOf(request, PushTokenDeleteBody)), token: null };

    // Counted after the shape, before the database: a malformed call costs no write, a guess at a code does.
    const now = (deps.now ?? Date.now)();
    const counted = pushTokenLimits(eventId, callerOf(request.headers, limits.secret), now);
    const { counts } = await store.limit(check(now, counted, []));
    const over = overLimit(counted, counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    if (input.token !== null) {
      const saved = await push.putToken(eventId, input.code, input.token);
      if (!saved) refuse({ code: "not-found", message: NO_SUCH_SIGNUP, fields: [{ path: "code", message: NO_SUCH_SIGNUP }] });
      body = { data: { saved: true } satisfies PushTokenReply };
    } else {
      body = { data: { deleted: await push.deleteToken(eventId, input.code) } satisfies PushTokenDeleteReply };
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      // A deadlock (40P01) is the database's, not a bug: try again, as for a lost connection.
      const unavailable = e instanceof StoreUnavailable || codeOf(e) === "40P01";
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
    };
    body = { error };
  }
  deps.log?.({ method: request.method, route, status, ms: Date.now() - started, requestId, eventId: loggedId });
  return reply(status, body, requestId, "no-store", retryAfter);
}
