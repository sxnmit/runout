// DMS8 team sign-up calls (contract: apps/mobile/tests/dms8-contract.md, part B). The same five
// database functions the web calls (0226_team_signups.sql: team_signup_info, register_team,
// set_team_signup, load_team_requests, set_team_request_status, through apps/events/lib/signup-api.ts
// and @runout/api's team-signups.ts). Team sign-up has no /api/v1 route yet (decision 0039, D-T04),
// and the app may not import @runout/api's database actions or a Supabase client (eslint.config.mjs),
// so this calls them the way lib/my-signups-remote.ts calls my_signup: plain REST to
// <project>/rest/v1/rpc/<function> with the publishable key. When routes land, only this file changes.
// The one route so far is a director's correction of a request (0230), on the app's server.
// The director key goes only into p_key in a body (the route: only its Authorization header); a captain's phone and email only into
// register_team's body. Nothing here keeps or logs what it sends or gets back.

import { teamRequestDetailsOnServer } from "@runout/api/client";
import { EventId } from "@runout/api/contract";
import { trimPhone } from "@runout/domain/signup";
import { checkTeamSignup, cleanName, type TeamRequest, type TeamRequestStatus, type TeamSignupInput } from "@runout/domain/team-signup";
import type { Config } from "./public-event.ts";

/** @runout/api's TeamSignupInfo: what anyone with the event's link may see. Team names only. */
export type TeamSignupInfo = { open: boolean; name: string; date: string; spotsLeft: number; requested: string[] };
/** @runout/api's TeamSignupAdmin: the director's view, with captains' phones and emails. */
export type TeamSignupAdmin = { open: boolean; requests: TeamRequest[] };
/** @runout/api's TeamSignupReply. "listed": this phone has already asked (never how that went). */
export type TeamSignupReply = { status: "requested" | "waitlisted" | "listed" };

type FailureKind = "unreachable" | "not-set-up" | "not-director" | "not-connected" | "refused";

/** How a call ended: the kinds the web's signup-api.ts and @runout/api's refusal() tell apart. */
export type TeamCallResult<T> = { ok: true; value: T } | { ok: false; kind: FailureKind; message: string };

/** The web's words (apps/events/lib/signup-api.ts and packages/api/src/db.ts). */
export const TEAM_UNREACHABLE = "Could not reach the server. Check your connection and try again.";
export const TEAM_NOT_SET_UP = "Sign-ups are not set up on the database yet.";
export const TEAM_NOT_CONNECTED = "The database is not connected.";
export const TEAM_WRONG_KEY = "That is not the director key for this event.";
/** packages/api/src/team-signups.ts's words. */
export const NO_SUCH_EVENT = "There is no event with that id.";
export const NO_SUCH_REQUEST = "There is no such team request for this event.";

export type TeamSignupServer = {
  info(id: string): Promise<TeamCallResult<TeamSignupInfo | null>>;
  register(id: string, team: TeamSignupInput): Promise<TeamCallResult<TeamSignupReply>>;
  requests(id: string, key: string): Promise<TeamCallResult<TeamSignupAdmin>>;
  setOpen(id: string, key: string, open: boolean): Promise<TeamCallResult<TeamSignupInfo>>;
  setStatus(id: string, key: string, requestId: string, status: TeamRequestStatus): Promise<TeamCallResult<null>>;
  /**
   * PUT /api/v1/events/:id/team-requests/:requestId/details (0230) on the app's server: the team name,
   * captain's contact and players' names, checked again there. The key goes only in the Authorization
   * header. Answers the changed fields' names.
   */
  edit(id: string, key: string, requestId: string, team: TeamSignupInput): Promise<TeamCallResult<{ fields: string[] }>>;
};

/** How long one call may take (lib/my-signups-remote.ts's REQUEST_TIMEOUT_MS). */
export const TEAM_CALL_TIMEOUT_MS = 8000;

// As @runout/api's check.ts: keys Runout makes are 36 characters; save_tournament takes 16 or more.
const MIN_KEY = 16;
const MAX_KEY = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// PostgREST's "no such function", and Postgres's.
const NO_SUCH_FUNCTION = new Set(["PGRST202", "42883"]);

const isId = (id: unknown): id is string => EventId.safeParse(id).success;
const isUuid = (id: string) => UUID.test(id);

/** As packages/api/src/db.ts: a database message as a sentence. */
const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

const fail = (kind: FailureKind, message: string): { ok: false; kind: FailureKind; message: string } => ({ ok: false, kind, message });

/** A failure when the id and key can't name an event a director may change (check.ts's checkRef), else null. */
const checkRef = (id: string, key: string) => {
  if (!isId(id)) return fail("refused", NO_SUCH_EVENT);
  if (typeof key !== "string" || key.length < MIN_KEY || key.length > MAX_KEY) return fail("not-director", TEAM_WRONG_KEY);
  return null;
};

/** The database's error body (PostgREST): its message and code, when it has them. */
function readError(body: unknown): { message?: string; code?: string } {
  if (typeof body !== "object" || body === null) return {};
  const e = body as Record<string, unknown>;
  return { message: typeof e.message === "string" ? e.message : undefined, code: typeof e.code === "string" ? e.code : undefined };
}

/** The director's correction routes' answers to a key that isn't the event's (lib/director/signups.ts's KEY_CODES). */
const KEY_CODES = new Set(["no-key", "wrong-key", "rate-limited"]);
/** apps/events/lib/signup-api.ts's words when the server's routes are off: a correction has no old way. */
export const NO_CORRECTIONS_HERE = "This server can't take corrections yet. Nothing was changed.";

/**
 * `config` null (no database in this build): every database call answers not-connected and sends nothing.
 * `origin`: the app's server (lib/api.ts's apiBaseFromEnv), for the one call that is a route (edit);
 * missing or null, edit answers not-connected and sends nothing. `fetch` is that route's.
 */
export function createTeamSignupServer(opts: {
  config: Config | null;
  request?: typeof fetch;
  timeoutMs?: number;
  origin?: string | null;
  fetch?: typeof fetch;
}): TeamSignupServer {
  const { config } = opts;
  const origin = opts.origin ?? null;
  const timeoutMs = opts.timeoutMs ?? TEAM_CALL_TIMEOUT_MS;

  /** One POST to <project>/rest/v1/rpc/<fn>, read the way @runout/api's refusal() reads a Supabase error. */
  async function rpc<T>(c: Config, fn: string, args: Record<string, unknown>): Promise<TeamCallResult<T>> {
    const request = opts.request ?? fetch;
    // Venue wifi stalls more often than it fails, and a phone's fetch has no time limit of its own.
    // A timer, as lib/api.ts, since AbortSignal.timeout isn't on every phone's JavaScript engine.
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((done) => {
      timer = setTimeout(() => {
        abort.abort();
        done("late");
      }, timeoutMs);
    });
    try {
      const reply = (async () => {
        const res = await request(`${c.url}/rest/v1/rpc/${fn}`, {
          method: "POST",
          headers: { apikey: c.key, Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(args),
          signal: abort.signal,
          cache: "no-store",
        });
        return { res, text: await res.text() };
      })();
      const answer = await Promise.race([reply, late]);
      if (answer === "late") return fail("unreachable", TEAM_UNREACHABLE);
      const { res, text } = answer;
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // Not JSON: a proxy page or a crash, so no answer from the database.
        return fail("unreachable", TEAM_UNREACHABLE);
      }
      // A 204 (a function that returns void) has no body: ok with null.
      if (res.ok) return { ok: true, value: body as T };
      const error = readError(body);
      // No code: the request never reached the database.
      if (!error.code || error.message === undefined) return fail("unreachable", TEAM_UNREACHABLE);
      if (NO_SUCH_FUNCTION.has(error.code)) return fail("not-set-up", TEAM_NOT_SET_UP);
      if (error.message === "wrong key") return fail("not-director", TEAM_WRONG_KEY);
      return fail("refused", sentence(error.message));
    } catch {
      return fail("unreachable", TEAM_UNREACHABLE);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async info(id) {
      if (!config) return fail("not-connected", TEAM_NOT_CONNECTED);
      if (!isId(id)) return { ok: true, value: null };
      return rpc<TeamSignupInfo | null>(config, "team_signup_info", { p_event_id: id });
    },
    async register(id, team) {
      if (!config) return fail("not-connected", TEAM_NOT_CONNECTED);
      if (!isId(id)) return fail("refused", NO_SUCH_EVENT);
      // The team size and SL cap are the event's: the database checks those.
      const problems = checkTeamSignup(team, null);
      if (problems.length > 0) return fail("refused", `${problems.join(". ")}.`);
      return rpc<TeamSignupReply>(config, "register_team", {
        p_event_id: id,
        // Cleaned as the form checked them (Unicode NFC, spaces collapsed); the database cleans the spaces again.
        p_team_name: cleanName(team.teamName),
        p_captain_name: cleanName(team.captainName),
        p_captain_phone: trimPhone(team.captainPhone),
        p_email: team.email.trim() || null,
        p_players: team.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
      });
    },
    async requests(id, key) {
      if (!config) return fail("not-connected", TEAM_NOT_CONNECTED);
      return checkRef(id, key) ?? rpc<TeamSignupAdmin>(config, "load_team_requests", { p_id: id, p_key: key });
    },
    async setOpen(id, key, open) {
      if (!config) return fail("not-connected", TEAM_NOT_CONNECTED);
      return checkRef(id, key) ?? rpc<TeamSignupInfo>(config, "set_team_signup", { p_id: id, p_key: key, p_open: open });
    },
    async setStatus(id, key, requestId, status) {
      if (!config) return fail("not-connected", TEAM_NOT_CONNECTED);
      const bad = checkRef(id, key);
      if (bad) return bad;
      if (!isUuid(requestId)) return fail("refused", NO_SUCH_REQUEST);
      const result = await rpc<null>(config, "set_team_request_status", { p_id: id, p_key: key, p_request_id: requestId, p_status: status });
      if (!result.ok && result.kind === "refused" && result.message === "No such request.") return fail("refused", NO_SUCH_REQUEST);
      return result.ok ? { ok: true, value: null } : result;
    },
    async edit(id, key, requestId, team) {
      // The server's route only (wrong keys are counted and limited there, as for a sign-up's correction).
      if (!origin) return fail("not-connected", TEAM_NOT_CONNECTED);
      const bad = checkRef(id, key);
      if (bad) return bad;
      if (!isUuid(requestId)) return fail("refused", NO_SUCH_REQUEST);
      // The form's checks; the team size, the SL cap and the other teams are the server's.
      const problems = checkTeamSignup(team, null);
      if (problems.length > 0) return fail("refused", `${problems.join(". ")}.`);
      const answer = await teamRequestDetailsOnServer(
        {
          id,
          key,
          requestId,
          team: {
            teamName: cleanName(team.teamName),
            captainName: cleanName(team.captainName),
            captainPhone: trimPhone(team.captainPhone),
            email: team.email.trim(),
            players: team.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
          },
        },
        { origin, timeoutMs, ...(opts.fetch ? { fetch: opts.fetch } : {}) },
      );
      if (answer.status === "changed") return { ok: true, value: answer.value };
      if (answer.status === "refused") return fail(KEY_CODES.has(answer.code) ? "not-director" : "refused", answer.message);
      if (answer.status === "use-legacy") return fail("refused", NO_CORRECTIONS_HERE);
      return fail("unreachable", TEAM_UNREACHABLE);
    },
  };
}
