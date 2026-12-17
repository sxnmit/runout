// The HTTP entry point for the practice routes under /api/v1/practice (issue
// #293), mounted by the events app beside the events routes. Framework-free,
// like venue-handle.ts, and in the same order, so a caller without a valid
// sign-in learns nothing and can't dodge the request limit:
//   1. the route (404 for no such address);
//   2. the server path is on (use-legacy without the database, the limits'
//      secret or the sign-in keys);
//   3. a shared drill's page needs no sign-in: it is counted by the caller's
//      address (hashed), 60 a minute, and answers the drill's text only;
//   4. every other route needs a verified Supabase sign-in token (401
//      not-signed-in; such requests are counted by address, 30 a minute);
//   5. the caller's requests are counted: 120 a minute per user (429);
//   6. the body's shape (400, 413, 415), then the rules (400 with the field,
//      404 for a drill or session that isn't the caller's, 422 for a limit).
// Answers carry no-store. The log line holds the method, the route pattern,
// the status, the time and the request id; never a token, a user id, a drill
// or session id, or a body.

import { randomUUID } from "node:crypto";
import { parseShareToken } from "@runout/domain/drills";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { DrillBody, SessionBody, ShareBody } from "../practice-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, staffLimits, unsignedStaffLimits, userOf, windowAt, type Limit, type LimitsConfig } from "./limits.ts";
import { MINUTE_MS } from "./limit-numbers.ts";
import {
  copyShared,
  createDrill,
  createSession,
  deleteDrill,
  deleteSession,
  editDrill,
  editSession,
  exportPractice,
  forgetPractice,
  getSession,
  listLibrary,
  listSessions,
  practiceProgress,
  readShared,
  shareDrill,
  type PracticeOutcome,
} from "./practice.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";

export type PracticeRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type PracticeErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type PracticeDeps = {
  /** Null (or a store without practice) when the server has no database here: every route answers use-legacy. */
  store: Store | null;
  /** Null without RUNOUT_LIMITS_SECRET: every route answers use-legacy. */
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL: every route answers use-legacy, never "let everyone in". */
  auth: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: PracticeRequestLog) => void;
  report?: (error: PracticeErrorReport) => void;
  requestId?: () => string;
  /** Makes a share link's token. Tests pass their own. */
  shareToken?: () => string;
};

export type PracticeRouteName =
  | "GET /api/v1/practice/drills"
  | "POST /api/v1/practice/drills"
  | "PUT /api/v1/practice/drills/:drillId"
  | "DELETE /api/v1/practice/drills/:drillId"
  | "PUT /api/v1/practice/drills/:drillId/share"
  | "GET /api/v1/practice/shared/:token"
  | "POST /api/v1/practice/shared/:token/copy"
  | "GET /api/v1/practice/sessions"
  | "POST /api/v1/practice/sessions"
  | "GET /api/v1/practice/sessions/:sessionId"
  | "PUT /api/v1/practice/sessions/:sessionId"
  | "DELETE /api/v1/practice/sessions/:sessionId"
  | "GET /api/v1/practice/progress"
  | "GET /api/v1/practice/export"
  | "DELETE /api/v1/practice";

/** True for a path the practice routes answer, so the events app's catch-all can hand it over. */
export const isPracticePath = (path: string) => /^\/api\/v1\/practice(\/|$)/.test(path);

type Matched = { name: PracticeRouteName; item?: string };

const PATH = /^\/api\/v1\/practice(?:\/(drills|shared|sessions|progress|export)(?:\/([^/]+)(?:\/(share|copy))?)?)?$/;

/** The route for a method and path, with the raw item from the path (not yet checked). */
export function practiceRoute(method: string, path: string): Matched | null {
  const m = PATH.exec(path);
  if (!m) return null;
  const [, kind, item, action] = m;
  const pick = (table: Partial<Record<string, PracticeRouteName>>): Matched | null => {
    const name = table[method];
    return name ? { name, item } : null;
  };
  if (kind === undefined) return pick({ DELETE: "DELETE /api/v1/practice" });
  if (kind === "progress" && item === undefined) return pick({ GET: "GET /api/v1/practice/progress" });
  if (kind === "export" && item === undefined) return pick({ GET: "GET /api/v1/practice/export" });
  if (kind === "drills") {
    if (item === undefined) return pick({ GET: "GET /api/v1/practice/drills", POST: "POST /api/v1/practice/drills" });
    if (action === undefined) return pick({ PUT: "PUT /api/v1/practice/drills/:drillId", DELETE: "DELETE /api/v1/practice/drills/:drillId" });
    if (action === "share") return pick({ PUT: "PUT /api/v1/practice/drills/:drillId/share" });
  }
  if (kind === "shared" && item !== undefined) {
    if (action === undefined) return pick({ GET: "GET /api/v1/practice/shared/:token" });
    if (action === "copy") return pick({ POST: "POST /api/v1/practice/shared/:token/copy" });
  }
  if (kind === "sessions") {
    if (item === undefined) return pick({ GET: "GET /api/v1/practice/sessions", POST: "POST /api/v1/practice/sessions" });
    if (action === undefined) {
      return pick({ GET: "GET /api/v1/practice/sessions/:sessionId", PUT: "PUT /api/v1/practice/sessions/:sessionId", DELETE: "DELETE /api/v1/practice/sessions/:sessionId" });
    }
  }
  return null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in to see your practice.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "Practice isn't switched on here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** The most any practice route reads, in bytes of request body: a full session with 40 scores and long notes is under 8 KB. */
export const MAX_PRACTICE_BYTES = 16_384;

/** Shared drill pages opened from one address in a minute. */
export const SHARED_PER_MINUTE = 60;

const SHARED_MESSAGE = (wait: string) => `Too many shared drills opened from this connection. Try again ${wait}.`;

export const sharedLimits = (caller: string, now: number): Limit[] => [
  { bucket: `practice-shared:${caller}`, ...windowAt(now, MINUTE_MS), max: SHARED_PER_MINUTE, message: SHARED_MESSAGE },
];

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_PRACTICE_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was changed.", fields: [{ path: "", message: "not JSON" }] });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) refuse({ code: "invalid", message: shape, fields: issues(parsed.error) });
  return parsed.data;
}

const uuidOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

/** A drill id from the path: "custom:<uuid>" (URL-encoded or not) or a bare uuid, as a library id. */
function drillIdOf(raw: string | undefined): string | null {
  let text: string;
  try {
    text = decodeURIComponent(raw ?? "");
  } catch {
    return null;
  }
  const id = uuidOf(text.startsWith("custom:") ? text.slice(7) : text);
  return id ? `custom:${id}` : null;
}

function settle<T>(outcome: PracticeOutcome<T>): T {
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
}

const DRILL_SHAPE = "A drill has a name, a set-up, a goal, a skill, a level, how it is scored and its top score, nothing else.";
const SESSION_SHAPE = "A session has a day, notes and a list of scores (a drill id and a number each), nothing else.";

export async function handlePractice(request: Request, deps: PracticeDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const found = practiceRoute(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    const practice = deps.store?.practice;
    if (!deps.store || !practice || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { store, limits, auth } = deps;
    const now = (deps.now ?? Date.now)();
    const counted = async (list: Limit[]) => {
      const over = overLimit(list, (await store.limit(check(now, list, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    };

    if (found.name === "GET /api/v1/practice/shared/:token") {
      await counted(sharedLimits(callerOf(request.headers, limits.secret), now));
      data = settle(await readShared(practice, parseShareToken(found.item)));
    } else {
      const token = bearerToken(request.headers.get("authorization"));
      const caller = token ? await verifyStaffToken(auth, token, now) : null;
      if (!caller) {
        await counted(unsignedStaffLimits(callerOf(request.headers, limits.secret), now));
        refuse({ code: "not-signed-in" });
      }
      const { userId } = caller;
      await counted(staffLimits(userOf(userId, limits.secret), now));
      const today = new Date(now).toISOString().slice(0, 10);

      switch (found.name) {
        case "GET /api/v1/practice/drills":
          data = settle(await listLibrary(practice, userId));
          break;
        case "POST /api/v1/practice/drills":
          data = settle(await createDrill(practice, userId, await body(request, DrillBody, DRILL_SHAPE)));
          break;
        case "PUT /api/v1/practice/drills/:drillId":
          data = settle(await editDrill(practice, userId, drillIdOf(found.item), await body(request, DrillBody, DRILL_SHAPE)));
          break;
        case "DELETE /api/v1/practice/drills/:drillId":
          data = settle(await deleteDrill(practice, userId, drillIdOf(found.item)));
          break;
        case "PUT /api/v1/practice/drills/:drillId/share": {
          const share = await body(request, ShareBody, "Sharing takes shared (true or false) and, to replace the link, newLink.");
          data = settle(await shareDrill(practice, userId, drillIdOf(found.item), share, deps.shareToken));
          break;
        }
        case "POST /api/v1/practice/shared/:token/copy":
          data = settle(await copyShared(practice, userId, parseShareToken(found.item)));
          break;
        case "GET /api/v1/practice/sessions":
          data = settle(await listSessions(practice, userId));
          break;
        case "POST /api/v1/practice/sessions":
          data = settle(await createSession(practice, userId, await body(request, SessionBody, SESSION_SHAPE), today));
          break;
        case "GET /api/v1/practice/sessions/:sessionId":
          data = settle(await getSession(practice, userId, uuidOf(found.item)));
          break;
        case "PUT /api/v1/practice/sessions/:sessionId":
          data = settle(await editSession(practice, userId, uuidOf(found.item), await body(request, SessionBody, SESSION_SHAPE), today));
          break;
        case "DELETE /api/v1/practice/sessions/:sessionId":
          data = settle(await deleteSession(practice, userId, uuidOf(found.item)));
          break;
        case "GET /api/v1/practice/progress":
          data = settle(await practiceProgress(practice, userId));
          break;
        case "GET /api/v1/practice/export":
          data = settle(await exportPractice(practice, userId, now));
          break;
        case "DELETE /api/v1/practice":
          data = settle(await forgetPractice(practice, userId));
          break;
      }
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      const unavailable = e instanceof StoreUnavailable || e instanceof AuthUnavailable;
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route: routeName, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = { code: failure.code, message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.", requestId, fields: failure.fields ?? [] };
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
  return reply(status, { data }, requestId);
}
