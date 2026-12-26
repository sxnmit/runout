// The /api/v1/leagues routes (docs/specs/leagues.md, L2). Framework-free like
// handle.ts: a web Request in, a web Response out. Rules are in
// @runout/domain/league; statements in @runout/db/league.
//
// Who may change a league: whoever holds its operator key (D-B05), sent as
// `Authorization: Bearer <key>`, stored only as its SHA-256. Wrong keys are
// counted and blocked like an event's director key. Reads are public and
// carry no key, code or contact field.
//
// Later tickets add routes from their own files: each exports a list of
// LeagueRoute, and LEAGUE_ROUTES below joins them, so tickets never edit the
// same lines.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { parseDirectorKey, type DirectorKey } from "@runout/domain/access";
import { StoreUnavailable, type Store } from "@runout/db/server";
import type { LeagueStore, LeagueTx, LockedLeague } from "@runout/db/league";
import { ERROR_STATUS, LEAGUE_SIGN_IN_HEADER, type ApiError } from "../../contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "../http.ts";
import {
  callerOf,
  check,
  keyBlock,
  keyBlockBucket,
  overLimit,
  pastWrongKeyLimit,
  saveLimits,
  secondsUntil,
  startsBlock,
  unsignedStaffLimits,
  waitInWords,
  windowAt,
  wrongKeyCounter,
  type Limit,
  type LimitsConfig,
} from "../limits.ts";
import { WRONG_KEY_BLOCK_MS } from "../limit-numbers.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "../staff-token.ts";
import { presentedHash } from "../device-keys.ts";
import { SETUP_ROUTES } from "./setup.ts";
import { TEAM_ROUTES } from "./teams.ts";
import { SCHEDULE_ROUTES } from "./schedule.ts";
import { RESULT_ROUTES } from "./results.ts";
import { PLAYOFF_ROUTES } from "./playoffs.ts";
import { PRIVACY_ROUTES } from "./privacy.ts";
import { NEAR_ROUTES } from "./near.ts";
import { HALL_ROUTES } from "./hall.ts";
import { CARRY_ROUTES } from "./carry.ts";
import { PUBLIC_READS_PER_MINUTE } from "../venue-finder-handle.ts";
import { WrongCode } from "./wrong-code.ts";

export { WrongCode };

/** Biggest league request body: a season's settings with 52 skipped dates fit in well under this. */
export const MAX_LEAGUE_BYTES = 8 * 1024;

export type LeagueRequestLog = { method: string; route: string; status: number; ms: number; requestId: string; leagueId: string | null };
export type LeagueErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type LeagueDeps = {
  /** The main store, for request limits. Null: every route answers use-legacy. */
  store: Store | null;
  league: LeagueStore | null;
  limits: LimitsConfig | null;
  /** Supabase sign-in keys, for "account" routes (issue 320). Null: those routes answer use-legacy; the others work as before. */
  auth?: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: LeagueRequestLog) => void;
  report?: (error: LeagueErrorReport) => void;
  requestId?: () => string;
};

/** What a route's run gets: path ids, the parsed body reader, and, for key routes, the locked league. */
export type LeagueContext = {
  params: Record<string, string>;
  tx: LeagueTx;
  /** The locked league, when the route needs the operator key (null for public and create routes). */
  league: LockedLeague | null;
  /** SHA-256 of the bearer key or code sent, for "code" routes, which check it themselves; null otherwise. */
  keyHash: string | null;
  /** The signed-in user (token subject), for "account" routes and signIn routes that sent a good token; null otherwise. */
  userId: string | null;
  /**
   * A signIn route was sent a sign-in token that didn't verify (run out, or not ours). It was
   * counted like any bad token; userId is null, and the route decides (a key-only step goes on).
   */
  signInFailed: boolean;
  /** The address's query string (GET /api/v1/leagues/near reads its search from it). */
  query: URLSearchParams;
  read<T>(schema: z.ZodType<T>, shape: string): Promise<T>;
  now: number;
};

export type LeagueRoute = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Like /api/v1/leagues/:leagueId/seasons/:seasonId. Ids are UUIDs. */
  pattern: string;
  /**
   * operator: the league's key is needed and the league is locked for the transaction.
   * code: a bearer key or code is needed and the route checks it (a captain code, a
   * player's leave code, or the operator key); it throws WrongCode when none fits.
   * account: a Supabase sign-in is needed (401 without one); the route reads only that account's rows.
   */
  access: "public" | "operator" | "create" | "code" | "account";
  /** A search or list read: each caller address may make PUBLIC_READS_PER_MINUTE a minute, as on the venue finder (429 past it). Public or signed-in. */
  publicReads?: true;
  /**
   * An operator route that also reads who is signed in (setting the league's
   * hall: only to a place that person owns or staffs). The operator key stays
   * in Authorization; the sign-in token goes in SIGN_IN_HEADER as
   * `Bearer <token>`. Optional: without it ctx.userId is null and the route
   * decides. A token that doesn't verify is counted like the account routes
   * (429 past the limit), then the route runs with userId null and
   * ctx.signInFailed set, so a step the key alone allows still works with a
   * token that has run out. Without sign-in keys (deps.auth) the route answers
   * use-legacy.
   */
  signIn?: "optional";
  run(ctx: LeagueContext): Promise<{ status?: number; data: unknown }>;
};

/** Where an operator route with signIn reads the sign-in token (the operator key keeps Authorization). */
export const SIGN_IN_HEADER = LEAGUE_SIGN_IN_HEADER;

/** Every league route. L3 to L6 add their lists here (one line each). */
export const LEAGUE_ROUTES: LeagueRoute[] = [...SETUP_ROUTES, ...TEAM_ROUTES, ...SCHEDULE_ROUTES, ...RESULT_ROUTES, ...PLAYOFF_ROUTES, ...PRIVACY_ROUTES, ...NEAR_ROUTES, ...HALL_ROUTES, ...CARRY_ROUTES];

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

type Compiled = { route: LeagueRoute; re: RegExp; names: string[] };
const compile = (routes: LeagueRoute[]): Compiled[] =>
  routes.map((route) => {
    const names: string[] = [];
    const re = new RegExp(`^${route.pattern.replace(/:([A-Za-z]+)/g, (_, n: string) => (names.push(n), `(${UUID})`))}$`, "i");
    return { route, re, names };
  });

let compiled: Compiled[] | null = null;

export function matchLeagueRoute(method: string, path: string, routes = LEAGUE_ROUTES): { route: LeagueRoute; params: Record<string, string> } | null {
  compiled ??= compile(LEAGUE_ROUTES);
  const table = routes === LEAGUE_ROUTES ? compiled : compile(routes);
  for (const c of table) {
    if (c.route.method !== method) continue;
    const m = c.re.exec(path);
    if (m) return { route: c.route, params: Object.fromEntries(c.names.map((n, i) => [n, m[i + 1].toLowerCase()])) };
  }
  return null;
}

export const isLeaguePath = (path: string) => /^\/api\/v1\/leagues(\/|$)/.test(path);

/** A league rule's refusal, in the words the screen shows. */
export const refused = (message: string, field?: string): never =>
  refuse({ code: "refused", message, fields: field ? [{ path: field, message }] : [] });

const MESSAGES: Partial<Record<keyof typeof ERROR_STATUS, string>> = {
  "no-key": "This needs the league's operator key.",
  "wrong-key": "That isn't this league's operator key. Nothing was changed.",
  "not-found": "No such league, season or division.",
  "not-signed-in": "Sign in to see your leagues.",
  unavailable: "The league service can't be reached right now. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on our side. Nothing was changed.",
};

const WRITE_MESSAGE = (wait: string) => `Lots of league changes just came from this connection, so it's paused. Nothing was changed. Try again ${wait}.`;

async function readBody<T>(request: Request, schema: z.ZodType<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_LEAGUE_BYTES);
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

/** Per caller, across leagues: generous for an operator setting up a season, low enough to stop a script. */
export const WRITES_PER_MINUTE = 120;

function blockedAnswer(until: number, now: number): never {
  const retryAfter = secondsUntil(until, now);
  return refuse({ code: "rate-limited", message: `Too many wrong keys or codes were tried here from this connection. Nothing was changed. Try again ${waitInWords(retryAfter)}.`, retryAfter });
}

/**
 * A wrong key: answered 429 while this caller's block for this league runs;
 * otherwise counted, and the 10th in a minute starts the block (still 403),
 * the 11th on are 429. The right key always goes through (it never gets here).
 */
async function wrongKey(store: Store, id: string, caller: string, now: number): Promise<never> {
  const { blockedUntil } = await store.limit(check(now, [], [keyBlockBucket(id, caller)]));
  if (blockedUntil && blockedUntil.getTime() > now) blockedAnswer(blockedUntil.getTime(), now);
  const { counts } = await store.limit(check(now, [wrongKeyCounter(id, caller, now)], []));
  if (startsBlock(counts[0])) await store.limit(check(now, [keyBlock(id, caller, now)], []));
  if (pastWrongKeyLimit(counts[0])) blockedAnswer(now + WRONG_KEY_BLOCK_MS, now);
  return refuse({ code: "wrong-key" });
}

export async function handleLeague(request: Request, deps: LeagueDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const found = matchLeagueRoute(request.method, path);
  const routeName = found ? `${found.route.method} ${found.route.pattern}` : `${request.method} unknown`;
  const leagueId = found?.params.leagueId ?? null;

  let status = 200;
  let data: unknown;
  let retryAfter: number | undefined;
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store || !deps.league || !deps.limits) refuse({ code: "use-legacy" });
    const { store, league: leagues, limits } = deps;
    const { route, params } = found;
    const now = (deps.now ?? Date.now)();
    const caller = callerOf(request.headers, limits.secret);

    let userId: string | null = null;
    let signInFailed = false;
    const signInFrom = route.access === "account" ? "authorization" : route.signIn ? SIGN_IN_HEADER : null;
    const sent = signInFrom ? request.headers.get(signInFrom) : null;
    if (signInFrom && (route.access === "account" || sent !== null)) {
      if (!deps.auth) refuse({ code: "use-legacy" });
      const token = bearerToken(sent);
      const signedIn = token ? await verifyStaffToken(deps.auth, token, now) : null;
      if (!signedIn) {
        // Counted by address (hashed), as on the venue routes, so tokens can't be guessed at speed.
        const unsigned = unsignedStaffLimits(caller, now);
        const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
        if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
        if (route.access === "account") refuse({ code: "not-signed-in" });
        signInFailed = true;
      } else userId = signedIn.userId;
    }

    let key: DirectorKey | null = null;
    if (route.signIn && !deps.auth) refuse({ code: "use-legacy" });
    if (route.access === "operator" || route.access === "code") {
      key = parseDirectorKey(request.headers.get("authorization"));
      if (!key) refuse({ code: "no-key" });
    }
    if (route.publicReads) {
      const counted: Limit[] = [
        { bucket: `league-near:${caller}`, ...windowAt(now, 60_000), max: PUBLIC_READS_PER_MINUTE, message: (wait) => `Too many league searches from this connection. Try again ${wait}.` },
      ];
      const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    }
    if (route.method !== "GET") {
      const counted: Limit[] =
        route.access === "create"
          ? saveLimits("league-create", caller, now, true)
          : [{ bucket: `league-write:${caller}`, ...windowAt(now, 60_000), max: WRITES_PER_MINUTE, message: WRITE_MESSAGE }];
      const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });
    }

    // A device key (0232) stands for the league's operator key or one of its teams' captain codes,
    // only in this league; the checks below and in the routes are unchanged.
    const presented = key ? await presentedHash(store, key, { league: leagueId as string }) : null;
    const keyHash = route.access === "code" ? presented : null;
    let result;
    try {
      result = await leagues.transaction(async (tx) => {
      let locked: LockedLeague | null = null;
      if (route.access === "operator") {
        locked = await tx.lockLeague(leagueId as string);
        if (!locked || !locked.keyHash || locked.keyHash !== presented) return { wrong: true as const };
      }
      return {
        wrong: false as const,
        out: await route.run({ params, tx, league: locked, keyHash, userId, now, query: url.searchParams, signInFailed, read: (schema, shape) => readBody(request, schema, shape) }),
      };
      });
    } catch (e) {
      // Nothing was written: the transaction rolled back.
      if (e instanceof WrongCode) await wrongKey(store, e.scope, caller, now);
      throw e;
    }
    if (result.wrong) await wrongKey(store, `league:${leagueId}`, caller, now);
    else {
      status = result.out.status ?? 200;
      data = result.out.data;
    }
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
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId, leagueId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId, leagueId });
  return reply(status, { data }, requestId);
}

