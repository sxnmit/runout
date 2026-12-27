// The HTTP entry point for the accounts routes (/api/v1/account and
// /api/v1/admin; account-contract.ts lists them). Framework-free, like
// venue-handle.ts, whose steps it follows in the same order, so a caller
// without a valid sign-in learns nothing and cannot dodge the request limit:
//   1. the route (404 for no such address);
//   2. the server path is on (use-legacy without the database, the limits'
//      secret or the sign-in keys);
//   3. the caller's Supabase token is verified (401 not-signed-in); a request
//      without a valid one is counted by the caller's address (then 429);
//   4. the caller's request is counted per user (429);
//   5. the body's shape (400, 413, 415);
//   6. the use case (accounts.ts): role table, then the database.
// Answers carry no-store. The request log holds the method, the route
// pattern, the status, the time and the request id; never a token, a user
// id, a code or a body.

import { randomUUID } from "node:crypto";
import { StoreUnavailable, type RankingsStore, type Store } from "@runout/db/server";
import {
  ChangeEmailBody,
  ClaimPlayerBody,
  ConsentBody,
  CreateAccountBody,
  DeleteAccountBody,
  FindAccountsBody,
  LinkPlayerBody,
  MergePlayersBody,
  PlayerSearchBody,
  UpdateAccountBody,
} from "../account-contract.ts";
import { EMAIL_CHANGE_OFF } from "@runout/domain/email-change";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, claimLimits, emailChangeLimits, overLimit, staffLimits, unsignedStaffLimits, userOf, type LimitsConfig } from "./limits.ts";
import { cancelEmailChange, readSignInEmail, requestEmailChange, type SignInEmailAuth } from "./sign-in-email.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";
import {
  adminUnlinkPlayer,
  changeConsent,
  claimPlayer,
  createAccount,
  deleteAccount,
  exportAccount,
  findAccounts,
  getAccount,
  linkPlayer,
  purgeAudit,
  readAudit,
  setRole,
  unlinkPlayer,
  updateAccount,
  type AccountOutcome,
} from "./accounts.ts";
import { adminUnlinkVenueAccount } from "./venue-finder.ts";
import { ratingHistoryOf, venueLinksOf } from "./account-export.ts";
import { findDuplicates, mergePlayers, previewMerge, searchPlayers } from "./player-merge.ts";

export type AccountRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type AccountErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type AccountDeps = {
  /** Null without RUNOUT_DATABASE_URL: every route answers use-legacy. */
  store: Store | null;
  /** Null without RUNOUT_LIMITS_SECRET: every route answers use-legacy. */
  limits: LimitsConfig | null;
  /** Null without RUNOUT_SUPABASE_URL: every route answers use-legacy, never "let everyone in". */
  auth: StaffAuthConfig | null;
  /**
   * Runs before an account is deleted, once the deletion is confirmed and
   * allowed: the app passes memberships.ts's endMembershipsOf, so a deleted
   * account leaves no Stripe subscription running. A throw leaves the account
   * as it is (StoreUnavailable answers unavailable).
   */
  beforeDelete?: (userId: string) => Promise<unknown>;
  /**
   * The rankings store, for the rating history in Download my data (account-export.ts). Without it the
   * export's rankings.ratingHistory is null; a failed read answers unavailable, like the rest of the export.
   */
  ratings?: RankingsStore | null;
  /**
   * Supabase Auth's email change (sign-in-email.ts), or null without RUNOUT_SUPABASE_URL and
   * the publishable key: the /account/email routes then answer use-legacy. Tests pass a stand-in.
   */
  signInEmail?: SignInEmailAuth | null;
  /** Waits (the email change answers no sooner than its floor); tests pass one that only records. */
  pause?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: AccountRequestLog) => void;
  report?: (error: AccountErrorReport) => void;
  requestId?: () => string;
};

export type AccountRouteName =
  | "GET /api/v1/account"
  | "POST /api/v1/account"
  | "PATCH /api/v1/account"
  | "DELETE /api/v1/account"
  | "GET /api/v1/account/export"
  | "PUT /api/v1/account/consents/:kind"
  | "POST /api/v1/account/players"
  | "DELETE /api/v1/account/players/:playerId"
  | "POST /api/v1/account/claims"
  | "DELETE /api/v1/admin/accounts/:userId/players/:playerId"
  | "POST /api/v1/admin/accounts/search"
  | "GET /api/v1/account/email"
  | "POST /api/v1/account/email"
  | "DELETE /api/v1/account/email"
  | "PUT /api/v1/admin/accounts/:userId/roles/:role"
  | "DELETE /api/v1/admin/accounts/:userId/roles/:role"
  | "GET /api/v1/admin/audit"
  | "POST /api/v1/admin/audit/purge"
  | "DELETE /api/v1/admin/venue-profiles/:id/account"
  | "GET /api/v1/admin/players/duplicates"
  | "POST /api/v1/admin/players/search"
  | "GET /api/v1/admin/players/merge"
  | "POST /api/v1/admin/players/merge";

type Matched = { name: AccountRouteName; a?: string; b?: string };

const ACCOUNT_PATH = /^\/api\/v1\/account(?:\/(export|consents|players|email|claims)(?:\/([^/]+))?)?$/;
const ADMIN_PLAYER_PATH = /^\/api\/v1\/admin\/accounts\/([^/]+)\/players\/([^/]+)$/;
const ROLE_PATH = /^\/api\/v1\/admin\/accounts\/([^/]+)\/roles\/([^/]+)$/;
const FIND_PATH = /^\/api\/v1\/admin\/accounts\/search$/;
const AUDIT_PATH = /^\/api\/v1\/admin\/audit(\/purge)?$/;
const HALL_LINK_PATH = /^\/api\/v1\/admin\/venue-profiles\/([^/]+)\/account$/;
const PLAYERS_PATH = /^\/api\/v1\/admin\/players\/(duplicates|search|merge)$/;

/** Whether a path belongs to these routes (the app's catch-all sends those here). */
export const isAccountPath = (path: string): boolean => /^\/api\/v1\/(account|admin)(\/|$)/.test(path.replace(/\/+$/, ""));

function route(method: string, path: string): Matched | null {
  if (FIND_PATH.test(path)) return method === "POST" ? { name: "POST /api/v1/admin/accounts/search" } : null;
  const adminPlayer = ADMIN_PLAYER_PATH.exec(path);
  if (adminPlayer) return method === "DELETE" ? { name: "DELETE /api/v1/admin/accounts/:userId/players/:playerId", a: adminPlayer[1], b: adminPlayer[2] } : null;
  const role = ROLE_PATH.exec(path);
  if (role) {
    if (method === "PUT") return { name: "PUT /api/v1/admin/accounts/:userId/roles/:role", a: role[1], b: role[2] };
    if (method === "DELETE") return { name: "DELETE /api/v1/admin/accounts/:userId/roles/:role", a: role[1], b: role[2] };
    return null;
  }
  const audit = AUDIT_PATH.exec(path);
  if (audit) {
    if (audit[1]) return method === "POST" ? { name: "POST /api/v1/admin/audit/purge" } : null;
    return method === "GET" ? { name: "GET /api/v1/admin/audit" } : null;
  }
  const players = PLAYERS_PATH.exec(path);
  if (players) {
    if (players[1] === "duplicates") return method === "GET" ? { name: "GET /api/v1/admin/players/duplicates" } : null;
    if (players[1] === "search") return method === "POST" ? { name: "POST /api/v1/admin/players/search" } : null;
    if (method === "GET") return { name: "GET /api/v1/admin/players/merge" };
    if (method === "POST") return { name: "POST /api/v1/admin/players/merge" };
    return null;
  }
  const hall = HALL_LINK_PATH.exec(path);
  if (hall) return method === "DELETE" ? { name: "DELETE /api/v1/admin/venue-profiles/:id/account", a: hall[1] } : null;
  const m = ACCOUNT_PATH.exec(path);
  if (!m) return null;
  const [, kind, item] = m;
  if (kind === undefined) {
    if (method === "GET") return { name: "GET /api/v1/account" };
    if (method === "POST") return { name: "POST /api/v1/account" };
    if (method === "PATCH") return { name: "PATCH /api/v1/account" };
    if (method === "DELETE") return { name: "DELETE /api/v1/account" };
    return null;
  }
  if (kind === "export") return item === undefined && method === "GET" ? { name: "GET /api/v1/account/export" } : null;
  if (kind === "email") {
    if (item !== undefined) return null;
    if (method === "GET") return { name: "GET /api/v1/account/email" };
    if (method === "POST") return { name: "POST /api/v1/account/email" };
    if (method === "DELETE") return { name: "DELETE /api/v1/account/email" };
    return null;
  }
  if (kind === "claims") return item === undefined && method === "POST" ? { name: "POST /api/v1/account/claims" } : null;
  if (kind === "consents") return item !== undefined && method === "PUT" ? { name: "PUT /api/v1/account/consents/:kind", a: item } : null;
  if (item === undefined) return method === "POST" ? { name: "POST /api/v1/account/players" } : null;
  return method === "DELETE" ? { name: "DELETE /api/v1/account/players/:playerId", a: item } : null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "Accounts aren't switched on here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

/** A player merge's two records, from the address: an id each, or a 400. */
function pairParams(url: URL): { a: string | null; b: string | null } {
  const a = url.searchParams.get("a");
  const b = url.searchParams.get("b");
  if (a === null || b === null) refuse({ code: "invalid", message: "A merge preview names two player records: ?a=<id>&b=<id>.", fields: [{ path: a === null ? "a" : "b", message: "missing" }] });
  return { a: idOf(a), b: idOf(b) };
}

/** A search sent any other way than its words in the body. */
const FIND_SHAPE = 'A search sends its words as { "query": "..." }, nothing else.';

/** The most any account route reads, in bytes of request body. */
const MAX_ACCOUNT_BYTES = 2_048;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_ACCOUNT_BYTES);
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

const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

/** A whole number from a query value, or null when absent; anything else is a 400. */
function numberParam(url: URL, name: string, max: number): number | null {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return null;
  if (!/^\d{1,15}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
    refuse({ code: "invalid", message: `${name} must be a whole number from 1 to ${max}.`, fields: [{ path: name, message: "not a whole number in range" }] });
  }
  return Number(raw);
}

/** An audit filter's action: a name like role.granted, or null when absent; anything else is a 400. */
function actionParam(url: URL): string | null {
  const raw = url.searchParams.get("action");
  if (raw === null || raw === "") return null;
  if (!/^[a-z][a-z_]{0,30}\.[a-z][a-z_]{0,40}$/.test(raw)) {
    refuse({ code: "invalid", message: "action must be an audit action, like role.granted.", fields: [{ path: "action", message: "not an audit action" }] });
  }
  return raw;
}

/** An audit filter's account: a user id, or null when absent; anything else is a 400. */
function accountParam(url: URL): string | null {
  const raw = url.searchParams.get("account");
  if (raw === null || raw === "") return null;
  const id = idOf(raw);
  if (!id) refuse({ code: "invalid", message: "account must be an account's id.", fields: [{ path: "account", message: "not an id" }] });
  return id;
}

function settle<T>(outcome: AccountOutcome<T>): T {
  if (outcome.ok) return outcome.reply;
  return refuse({ code: outcome.code, message: outcome.message, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [], retryAfter: outcome.retryAfter });
}

export async function handleAccount(request: Request, deps: AccountDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store?.accounts || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { limits, auth } = deps;
    const store = deps.store;
    const accounts = store.accounts!;
    const now = (deps.now ?? Date.now)();

    const token = bearerToken(request.headers.get("authorization"));
    const caller = token ? await verifyStaffToken(auth, token, now) : null;
    if (!caller) {
      const unsigned = unsignedStaffLimits(callerOf(request.headers, limits.secret), now);
      const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
      if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
      refuse({ code: "not-signed-in" });
    }
    const { userId } = caller;

    const counted = staffLimits(userOf(userId, limits.secret), now);
    const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
    if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

    switch (found.name) {
      case "GET /api/v1/account":
        data = settle(await getAccount(accounts, userId));
        break;
      case "POST /api/v1/account": {
        const parsed = await body(request, CreateAccountBody, "A new account needs a display name and your answers to the terms, the privacy notice and marketing.");
        data = settle(await createAccount(accounts, { userId, body: parsed }));
        break;
      }
      case "PATCH /api/v1/account": {
        const { displayName } = await body(request, UpdateAccountBody, "A profile change names the new display name, nothing else.");
        data = settle(await updateAccount(accounts, { userId, displayName }));
        break;
      }
      case "DELETE /api/v1/account": {
        const { confirm } = await body(request, DeleteAccountBody, 'Deleting an account needs { "confirm": "delete my account" }.');
        data = settle(await deleteAccount(accounts, { userId, confirm }, deps.beforeDelete));
        break;
      }
      case "GET /api/v1/account/email":
      case "POST /api/v1/account/email":
      case "DELETE /api/v1/account/email": {
        const signInEmail = deps.signInEmail;
        if (!signInEmail) refuse({ code: "use-legacy", message: EMAIL_CHANGE_OFF });
        if (found.name === "GET /api/v1/account/email") {
          data = settle(await readSignInEmail(accounts, { userId, now }));
          break;
        }
        if (found.name === "DELETE /api/v1/account/email") {
          data = settle(await cancelEmailChange(accounts, { userId, now }));
          break;
        }
        // Counted before the body or the address is read, refused requests included.
        const counted = emailChangeLimits(userOf(userId, limits.secret), now);
        const tooMany = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
        if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
        const { email } = await body(request, ChangeEmailBody, "An email change names the new address, nothing else.");
        data = settle(
          await requestEmailChange(accounts, signInEmail, {
            userId,
            token: token!,
            email,
            redirectTo: `${url.origin}/account`,
            now,
            pause: deps.pause,
            startedAt: started,
          }),
        );
        break;
      }
      case "GET /api/v1/account/export":
        data = settle(await exportAccount(accounts, { userId }, deps.ratings ? ratingHistoryOf(deps.ratings) : undefined, venueLinksOf(store.venueStaff, store.venues)));
        break;
      case "PUT /api/v1/account/consents/:kind": {
        const { granted, version } = await body(request, ConsentBody, 'A consent change is { "granted": true, "version": "<the version you read>" } or { "granted": false }.');
        data = settle(await changeConsent(accounts, { userId, kind: found.a ?? null, granted, version: version ?? null }));
        break;
      }
      case "POST /api/v1/account/players": {
        const { eventId, code } = await body(request, LinkPlayerBody, "Linking a player needs the event and the private code from your sign-up link.");
        data = settle(await linkPlayer(accounts, { userId, eventId, code }));
        break;
      }
      case "DELETE /api/v1/account/players/:playerId":
        data = settle(await unlinkPlayer(accounts, { userId, playerId: idOf(found.a) }));
        break;
      case "POST /api/v1/account/claims": {
        // Counted before the body or the code is read, wrong codes included (decision 0046).
        const counted = claimLimits(userOf(userId, limits.secret), now);
        const tooMany = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
        if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
        const { code } = await body(request, ClaimPlayerBody, 'A claim sends the code the director showed you as { "code": "..." }, nothing else.');
        data = settle(await claimPlayer(accounts, { userId, code }));
        break;
      }
      case "DELETE /api/v1/admin/accounts/:userId/players/:playerId":
        data = settle(await adminUnlinkPlayer(accounts, { userId, targetId: idOf(found.a), playerId: idOf(found.b) }));
        break;
      case "POST /api/v1/admin/accounts/search": {
        const { query } = await body(request, FindAccountsBody, FIND_SHAPE);
        data = settle(await findAccounts(accounts, { userId, query }));
        break;
      }
      case "PUT /api/v1/admin/accounts/:userId/roles/:role":
      case "DELETE /api/v1/admin/accounts/:userId/roles/:role":
        data = settle(await setRole(accounts, { userId, targetId: idOf(found.a), role: found.b ?? null, grant: request.method === "PUT" }));
        break;
      case "GET /api/v1/admin/audit":
        data = settle(
          await readAudit(accounts, {
            userId,
            limit: numberParam(url, "limit", 200),
            before: numberParam(url, "before", Number.MAX_SAFE_INTEGER),
            action: actionParam(url),
            account: accountParam(url),
          }),
        );
        break;
      case "POST /api/v1/admin/audit/purge":
        data = settle(await purgeAudit(accounts, { userId, now }));
        break;
      case "GET /api/v1/admin/players/duplicates":
      case "POST /api/v1/admin/players/search":
      case "GET /api/v1/admin/players/merge":
      case "POST /api/v1/admin/players/merge": {
        const merge = store.playerMerge;
        if (!merge) refuse({ code: "use-legacy" });
        if (found.name === "GET /api/v1/admin/players/duplicates") data = settle(await findDuplicates(accounts, merge, { userId }));
        else if (found.name === "POST /api/v1/admin/players/search") {
          const { query } = await body(request, PlayerSearchBody, 'A player search sends its words as { "query": "..." }, nothing else.');
          data = settle(await searchPlayers(accounts, merge, { userId, query }));
        } else if (found.name === "GET /api/v1/admin/players/merge") data = settle(await previewMerge(accounts, merge, { userId, ...pairParams(url) }));
        else {
          const input = await body(request, MergePlayersBody, "A merge sends the two records and the preview's token: { a, b, token }.");
          data = settle(await mergePlayers(accounts, merge, { userId, ...input }));
        }
        break;
      }
      case "DELETE /api/v1/admin/venue-profiles/:id/account":
        if (!store.venues) refuse({ code: "use-legacy" });
        data = settle(await adminUnlinkVenueAccount(store.venues, accounts, { userId, venueId: idOf(found.a), now }));
        break;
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
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
    };
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
  return reply(status, { data }, requestId);
}
