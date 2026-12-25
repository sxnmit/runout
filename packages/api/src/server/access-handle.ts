// The HTTP entry point for the device access routes (access-contract.ts; migration 0232;
// docs/decisions/0041-get-my-events-back.md). Framework-free, and in account-handle.ts's order,
// so a caller without a valid sign-in learns nothing and can't dodge the request limit:
//   1. the route (404 for no such address);
//   2. the server path is on (use-legacy without the database, the limits' secret or the
//      sign-in keys);
//   3. the Supabase token is verified (401 not-signed-in); a request without a valid one is
//      counted by the caller's address (then 429);
//   4. the request is counted per user (429), and recoveries per user per hour;
//   5. the body's shape (400, 413, 415);
//   6. the database function (0232), which decides.
// A wrong key on a claim is counted like a wrong key anywhere: ten in a minute block that thing
// for this caller. A thing that doesn't exist answers the same as a wrong key.
//
// Never logged or reported: a key, a device key, a token, a user id, a body or a name. Every
// answer is no-store; recover's carries the new device keys, and a claim with a device carries
// that one device key (0234); nothing else does.

import { randomUUID } from "node:crypto";
import { parseDirectorKey } from "@runout/domain/access";
import { StoreUnavailable, type AccessKind, type DeviceKind, type Store } from "@runout/db/server";
import { ClaimBody, MAX_RECOVERED, RecoverBody, type AccessReply, type ClaimReply, type RecoverReply, type RecoveredThing, type RemoveDeviceReply } from "../access-contract.ts";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import {
  callerOf,
  check,
  keyBlock,
  keyBlockBucket,
  overLimit,
  pastWrongKeyLimit,
  secondsUntil,
  staffLimits,
  startsBlock,
  unsignedStaffLimits,
  userOf,
  waitInWords,
  windowAt,
  wrongKeyCounter,
  type Limit,
  type LimitsConfig,
} from "./limits.ts";
import { WRONG_KEY_BLOCK_MS } from "./limit-numbers.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";
import { hashKey } from "./save-event.ts";
import { newDeviceKey } from "./device-keys.ts";

export type AccessRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type AccessErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type AccessDeps = {
  /** Null without RUNOUT_DATABASE_URL: every route answers use-legacy. */
  store: Store | null;
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL: every route answers use-legacy. */
  auth: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: AccessRequestLog) => void;
  report?: (error: AccessErrorReport) => void;
  requestId?: () => string;
  /** Tests pass their own; the app uses random device keys. */
  newKey?: () => string;
};

export type AccessRouteName = "POST /api/v1/access/claim" | "POST /api/v1/access/recover" | "GET /api/v1/access" | "DELETE /api/v1/access/devices/:deviceId";

const ACCESS_PATH = /^\/api\/v1\/access(?:\/(claim|recover|devices\/([^/]+)))?$/;

/** Whether a path belongs to these routes (the app's catch-all sends those here). */
export const isAccessPath = (path: string): boolean => /^\/api\/v1\/access(\/|$)/.test(path.replace(/\/+$/, ""));

function route(method: string, path: string): { name: AccessRouteName; deviceId?: string } | null {
  const m = ACCESS_PATH.exec(path);
  if (!m) return null;
  if (m[1] === undefined) return method === "GET" ? { name: "GET /api/v1/access" } : null;
  if (m[1] === "claim") return method === "POST" ? { name: "POST /api/v1/access/claim" } : null;
  if (m[1] === "recover") return method === "POST" ? { name: "POST /api/v1/access/recover" } : null;
  return method === "DELETE" ? { name: "DELETE /api/v1/access/devices/:deviceId", deviceId: m[2] } : null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "Getting your events back isn't switched on here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

export const WRONG_THING_KEY = "That key doesn't open this. Nothing was linked.";
export const TAKEN = "This is already linked to another Runout account. Its key still works on this device.";
export const NO_ACCOUNT = "Finish making your Runout account first, then try again.";
export const TOO_MANY_DEVICES = (max: number) =>
  `You already have ${max} devices with your events on them. Remove one under Your devices, then try again.`;
export const NO_SUCH_DEVICE = "That device isn't on your list. It may have been removed already.";

/** Recoveries per account per hour: a device does it once; a script can't mint keys forever. */
export const RECOVERS_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;
const RECOVER_MESSAGE = (wait: string) => `That's a lot of tries to get your events back. Try again ${wait}.`;
const MAX_ACCESS_BYTES = 1_024;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_ACCESS_BYTES);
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

/** The scope a wrong key is counted in: the thing, so one thing's guesses never block another's. */
const scopeOf = (kind: AccessKind, id: string) => `access:${kind}:${id}`;

function blocked(until: number, now: number): never {
  const retryAfter = secondsUntil(until, now);
  return refuse({ code: "rate-limited", message: `Too many wrong keys were tried here from this connection. Nothing was linked. Try again ${waitInWords(retryAfter)}.`, retryAfter });
}

/** A wrong key: counted; the 10th in a minute starts a block (still 403), later ones are 429. */
async function wrongKey(store: Store, scope: string, caller: string, now: number): Promise<never> {
  const { counts } = await store.limit(check(now, [wrongKeyCounter(scope, caller, now)], []));
  if (startsBlock(counts[0])) await store.limit(check(now, [keyBlock(scope, caller, now)], []));
  if (pastWrongKeyLimit(counts[0])) blocked(now + WRONG_KEY_BLOCK_MS, now);
  return refuse({ code: "wrong-key", message: WRONG_THING_KEY, fields: [{ path: "key", message: WRONG_THING_KEY }] });
}

/** Recoveries and one-thing keys share this per-account hourly count: a script can't mint keys forever. */
const hourlyKeys = (user: string, now: number): Limit[] => [{ bucket: `access-recover:${user}`, ...windowAt(now, HOUR_MS), max: RECOVERS_PER_HOUR, message: RECOVER_MESSAGE }];

async function claim(deps: AccessDeps, store: Store, request: Request, userId: string, user: string, caller: string, now: number): Promise<ClaimReply> {
  const input = await body(request, ClaimBody, "Send the kind (event, league or team), its id and the key this device holds for it, and which device this is if it should get its own key, nothing else.");
  const id = input.kind === "event" ? input.id : input.id.toLowerCase();
  const scope = scopeOf(input.kind, id);
  const { blockedUntil } = await store.limit(check(now, [], [keyBlockBucket(scope, caller)]));
  if (blockedUntil && blockedUntil.getTime() > now) blocked(blockedUntil.getTime(), now);
  // Codes and keys the apps hold are 16 to 200 characters; anything else is a wrong key, counted.
  const key = parseDirectorKey(`Bearer ${input.key}`);
  if (!key) return wrongKey(store, scope, caller, now);
  if (input.kind !== "event" && !Uuid.safeParse(id).success) return wrongKey(store, scope, caller, now);
  const status = await store.access!.claim(userId, input.kind, id, hashKey(key));
  switch (status) {
    case "claimed":
    case "already":
      return input.device ? { status, ...(await grantOne(deps, store, userId, user, now, input.device, input.deviceId?.toLowerCase() ?? null, input.kind, id)) } : { status };
    case "taken":
      return refuse({ code: "conflict", message: TAKEN, fields: [{ path: "id", message: TAKEN }] });
    case "no-account":
      return refuse({ code: "conflict", message: NO_ACCOUNT, fields: [{ path: "account", message: NO_ACCOUNT }] });
    default:
      return wrongKey(store, scope, caller, now);
  }
}

/**
 * 0234: this device's own key for one thing the account now owns, after a claim. Only that thing's
 * key on this device changes. Nothing (no key) if the thing went in the meantime.
 */
async function grantOne(deps: AccessDeps, store: Store, userId: string, user: string, now: number, device: DeviceKind, deviceId: string | null, kind: AccessKind, id: string): Promise<{ deviceId?: string; key?: string }> {
  const hourly = hourlyKeys(user, now);
  const over = overLimit(hourly, (await store.limit(check(now, hourly, []))).counts, now);
  if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
  const key = (deps.newKey ?? newDeviceKey)();
  const result = await store.access!.grant(userId, deviceId, device, kind, id, hashKey(key as never));
  switch (result.status) {
    case "ok":
      return { deviceId: result.deviceId, key };
    case "too-many-devices":
      return refuse({ code: "conflict", message: TOO_MANY_DEVICES(result.max), fields: [{ path: "deviceId", message: TOO_MANY_DEVICES(result.max) }] });
    case "no-account":
      return refuse({ code: "conflict", message: NO_ACCOUNT, fields: [{ path: "account", message: NO_ACCOUNT }] });
    case "not-owner":
      // Deleted between the claim and now: linked, but nothing to hand a key for.
      return {};
    default:
      throw new Error("server_access_grant refused checked input");
  }
}

async function recover(deps: AccessDeps, store: Store, request: Request, userId: string, user: string, now: number): Promise<RecoverReply> {
  const input = await body(request, RecoverBody, "Send which kind of device this is (phone or browser) and its id from an earlier recovery, if any, nothing else.");
  const hourly = hourlyKeys(user, now);
  const over = overLimit(hourly, (await store.limit(check(now, hourly, []))).counts, now);
  if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
  const make = deps.newKey ?? newDeviceKey;
  const keys = Array.from({ length: MAX_RECOVERED }, () => make());
  const result = await store.access!.recover(userId, input.deviceId?.toLowerCase() ?? null, input.device, keys.map((k) => hashKey(k as never)));
  switch (result.status) {
    case "ok": {
      const things: RecoveredThing[] = result.things.map((t) => ({
        kind: t.kind,
        id: t.id,
        name: t.name,
        key: keys[t.slot - 1],
        ...(t.eventKind ? { eventKind: t.eventKind } : {}),
        ...(t.date ? { date: t.date } : {}),
        ...(t.leagueId ? { leagueId: t.leagueId } : {}),
        ...(t.seasonId ? { seasonId: t.seasonId } : {}),
        ...(t.leagueName ? { leagueName: t.leagueName } : {}),
      }));
      return { deviceId: result.deviceId, things };
    }
    case "nothing":
      return { deviceId: null, things: [] };
    case "too-many-devices":
      return refuse({ code: "conflict", message: TOO_MANY_DEVICES(result.max), fields: [{ path: "deviceId", message: TOO_MANY_DEVICES(result.max) }] });
    case "no-account":
      return refuse({ code: "conflict", message: NO_ACCOUNT, fields: [{ path: "account", message: NO_ACCOUNT }] });
    default:
      // The body was checked above, so the database refusing it is a bug here.
      throw new Error("server_access_recover refused checked input");
  }
}

export async function handleAccess(request: Request, deps: AccessDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store?.access || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { store, limits, auth } = deps as { store: Store; limits: LimitsConfig; auth: StaffAuthConfig };
    const now = (deps.now ?? Date.now)();
    const caller = callerOf(request.headers, limits.secret);

    const token = bearerToken(request.headers.get("authorization"));
    const signedIn = token ? await verifyStaffToken(auth, token, now) : null;
    if (!signedIn) {
      const unsigned = unsignedStaffLimits(caller, now);
      const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
      if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
      refuse({ code: "not-signed-in" });
    }
    const { userId } = signedIn;
    const user = userOf(userId, limits.secret);
    const counted = staffLimits(user, now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    switch (found.name) {
      case "POST /api/v1/access/claim":
        data = await claim(deps, store, request, userId, user, caller, now);
        break;
      case "POST /api/v1/access/recover":
        data = await recover(deps, store, request, userId, user, now);
        break;
      case "GET /api/v1/access":
        data = (await store.access!.list(userId)) satisfies AccessReply;
        break;
      case "DELETE /api/v1/access/devices/:deviceId": {
        const parsed = Uuid.safeParse(found.deviceId ?? "");
        // Not this account's, or no such device: the same answer.
        if (!parsed.success || !(await store.access!.removeDevice(userId, parsed.data.toLowerCase()))) {
          refuse({ code: "not-found", message: NO_SUCH_DEVICE, fields: [{ path: "deviceId", message: NO_SUCH_DEVICE }] });
        }
        data = { removed: true } satisfies RemoveDeviceReply;
        break;
      }
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      const unavailable = e instanceof StoreUnavailable || e instanceof AuthUnavailable || codeOf(e) === "40P01";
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
  return reply(status, { data }, requestId, "no-store");
}
