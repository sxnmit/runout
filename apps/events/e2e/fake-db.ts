import type { BrowserContext } from "@playwright/test";
import { toPublic as toPublicTournament, type Tournament } from "@runout/domain/engine";
import { phoneKey, trimPhone, type Registration } from "@runout/domain/signup";
import { cleanName, teamSignupProblems, type TakenTeam, type TeamRequest, type TeamSignupInput } from "@runout/domain/team-signup";
import { toPublic as toPublicTeamEvent, type TeamEvent } from "@runout/domain/teams";

// The suite is built against a database address nothing listens on (see the
// test:e2e script). Here the database is replaced by an in-memory stand-in that
// follows the same rules as packages/db/supabase/migrations (packages/db/tests/db.test.ts checks the
// real script): key check, a save based on an old revision is refused, private
// data only with the key. Each browser context is a separate device.

export type Row = {
  key: string;
  state: {
    id: string;
    updatedAt: number;
    name?: string;
    date?: string;
    entryFee?: number;
    status?: string;
    cancelled?: unknown;
    finished?: { winner: string; runnerUp: string | null };
    // A team event's public copy.
    kind?: string;
    maxTeams?: number;
    teamSize?: number;
    slCap?: number;
    teams?: { name: string; secured?: boolean; players?: { name: string; sl: number }[] }[];
  };
  priv: unknown;
  rev: number;
  /** When the event was last saved, on the stand-in's own clock (see `tick`). */
  savedAt?: number;
  /**
   * Set once the director has opened sign-ups, as the database does with signup_settings.
   * `codes` maps each sign-up's private code to its registration id (0011_signup_codes.sql
   * keeps only a hash; this stand-in has nothing to hide).
   */
  signup?: { open: boolean; cap: number | null; registrations: Registration[]; codes?: Record<string, string> };
  /** Set once the director of a team event has opened sign-ups, as the database does with team_signup_settings. */
  teamSignup?: { open: boolean; requests: FakeTeamRequest[] };
};
/** A team request as the stand-in keeps it: `statusAt` is when its status last changed, on the stand-in's clock. */
export type FakeTeamRequest = TeamRequest & { statusAt?: number };
export type Db = Map<string, Row>;
export type Options = {
  down?: () => boolean;
  /** Drop only the acknowledgment of an accepted save, after the row is durable. */
  loseSaveReply?: (rev: number) => boolean;
  /** Called before a database function answers; the answer waits for the promise it returns. */
  hold?: (fn: string) => Promise<void> | undefined;
  /** Behave like a database where the script has not been re-run since revisions were added. */
  beforeRevisions?: boolean;
  /**
   * Answer the server's /api/v1 event routes (save, load, revision, sign-up
   * summary and sign-up, and the director's sign-up list, settings and
   * status changes) from the
   * same map, the way the real route handlers answer with a database behind
   * them, instead of the built app's handlers, which have none here and
   * answer use-legacy. The rules themselves are tested on the real handlers
   * in packages/api/tests; this checks what the browser sends and does.
   */
  server?: boolean;
  /** With `server`, the director load route answers 503 `unavailable`, as when the server cannot reach the database. */
  loadUnavailable?: boolean;
  /**
   * With `server`, the sign-up route answers 429 `rate-limited` once this many
   * sign-ups have come through it, the way the request limits answer the 6th
   * sign-up from one connection in 10 minutes (packages/api/src/server/limit-numbers.ts).
   */
  signupsBeforeLimit?: number;
  /**
   * With `server`, a wrong key on the director's sign-up routes answers 429
   * `rate-limited` in the server's words, as after 10 wrong keys in a minute
   * from one connection (packages/api/src/server/limit-numbers.ts).
   */
  wrongKeyBlocked?: boolean;
  /** Every database and API call this device makes, as "METHOD path", for tests that check which path was taken. */
  calls?: string[];
};

// Ids of deleted events, as packages/db/supabase/migrations/0010_event_lifecycle.sql keeps them.
const tombstones = new WeakMap<Db, Set<string>>();
/** The deleted events of one stand-in database. */
export const deletedIds = (db: Db): Set<string> => {
  let ids = tombstones.get(db);
  if (!ids) tombstones.set(db, (ids = new Set()));
  return ids;
};

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const NO_SUCH_FUNCTION = { code: "PGRST202", message: "Could not find the function" };
const NO_SUCH_COLUMN = { code: "42703", message: "column tournaments.rev does not exist" };
const TEAM_RPCS = ["team_signup_info", "register_team", "set_team_signup", "load_team_requests", "set_team_request_status"];

// A counter standing in for the database's clock, so "saved after" and "changed
// after" never tie within one millisecond.
let clock = 0;
const tick = () => ++clock;

export async function connect(context: BrowserContext, db: Db, opts: Options = {}) {
  if (opts.server) await serve(context, db, opts);
  await context.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (opts.down?.()) return route.abort("connectionfailed");
    const url = new URL(request.url());
    opts.calls?.push(`${request.method()} ${url.pathname}${url.searchParams.get("select") ? `?select=${url.searchParams.get("select")}` : ""}`);
    const fn = url.pathname.split("/rpc/")[1];
    if (fn) await opts.hold?.(fn);
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

    if (url.pathname.endsWith("/rpc/save_tournament")) {
      const body = request.postDataJSON();
      const { p_id, p_key, p_state, p_private } = body;
      const sendsRevision = "p_base_rev" in body;
      if (sendsRevision && opts.beforeRevisions) return json(404, NO_SUCH_FUNCTION);
      // A device that missed the delete can never bring the event back.
      if (deletedIds(db).has(p_id)) return json(400, { code: "P0001", message: "this event was deleted" });
      const row = db.get(p_id);
      if (row && row.key !== p_key) return json(400, { message: "wrong key" });
      const stale = row && (sendsRevision ? body.p_base_rev !== row.rev : p_state.updatedAt < row.state.updatedAt);
      if (stale) return json(200, opts.beforeRevisions ? null : { status: "stale", rev: row.rev });
      const rev = (row?.rev ?? 0) + 1;
      // Sign-ups live in their own tables, so a save of the event keeps them.
      db.set(p_id, { ...row, key: p_key, state: p_state, priv: p_private, rev, savedAt: tick() });
      if (opts.loseSaveReply?.(rev)) return route.abort("connectionfailed");
      return json(200, opts.beforeRevisions ? null : { status: "saved", rev });
    }
    if (url.pathname.endsWith("/rpc/load_event")) {
      if (opts.beforeRevisions) return json(404, NO_SUCH_FUNCTION);
      const { p_id, p_key } = request.postDataJSON();
      const row = db.get(p_id);
      return row && row.key === p_key ? json(200, { private: row.priv, state: row.state, rev: row.rev }) : json(400, { message: "wrong key" });
    }
    if (url.pathname.endsWith("/rpc/load_private")) {
      const { p_id, p_key } = request.postDataJSON();
      const row = db.get(p_id);
      return row && row.key === p_key ? json(200, row.priv) : json(400, { message: "wrong key" });
    }
    if (url.pathname.endsWith("/tournaments")) {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      const wantsRev = url.searchParams.get("select") === "rev";
      if (wantsRev && opts.beforeRevisions) return json(400, NO_SUCH_COLUMN);
      const row = db.get(id);
      const found = row && (wantsRev ? { rev: row.rev } : { state: row.state });
      const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      if (wantsObject) return found ? json(200, found) : json(406, { message: "no rows" });
      return json(200, found ? [found] : []);
    }
    const rpc = url.pathname.split("/rpc/")[1];
    // Deleting. Follows packages/db/supabase/migrations/0010_event_lifecycle.sql.
    if (rpc === "event_deleted") return json(200, deletedIds(db).has(request.postDataJSON().p_id));
    if (rpc === "delete_event") {
      const { p_id, p_key } = request.postDataJSON();
      if (deletedIds(db).has(p_id)) return json(200, { status: "deleted" });
      const row = db.get(p_id);
      if (!row) return json(400, { code: "P0001", message: "no such event" });
      if (row.key !== p_key) return json(400, { message: "wrong key" });
      // Sign-ups, their contact details and the private copy go with it.
      db.delete(p_id);
      deletedIds(db).add(p_id);
      return json(200, { status: "deleted" });
    }
    // Player sign-up. Follows the same rules as packages/db/supabase/migrations/0002_signups.sql
    // and 0011_signup_codes.sql.
    const open = ["signup_info", "register_player", "sign_up", "my_signup", "cancel_signup"];
    if (rpc && [...open, "set_signup", "load_registrations", "set_registration_status"].includes(rpc)) {
      const body = request.postDataJSON();
      const row = db.get(body.p_event_id ?? body.p_id);
      const directorOnly = !open.includes(rpc);
      if (directorOnly && !(row && row.key === body.p_key)) return json(400, { message: "wrong key" });
      if (rpc === "signup_info") return json(200, row ? info(row) : null);
      // The sign-up a code belongs to, as the code holder sees it.
      const byCode = (code: unknown) => {
        const id = typeof code === "string" ? row?.signup?.codes?.[code] : undefined;
        return row?.signup?.registrations.find((e) => e.id === id);
      };
      const mine = (e: Registration) => ({
        name: e.name,
        status: e.status,
        withdrawnBy: e.status !== "withdrawn" ? null : e.cancelledAt != null ? "player" : "director",
      });
      if (rpc === "my_signup") {
        const e = byCode(body.p_code);
        return json(200, e ? mine(e) : null);
      }
      if (rpc === "cancel_signup") {
        const e = byCode(body.p_code);
        if (!row?.signup || !e) return json(400, { code: "P0001", message: "this sign-up link does not work. Ask the host" });
        if (row.state.status !== "setup") return json(400, { code: "P0001", message: "the tournament has started. Ask the host" });
        if (e.status !== "withdrawn") {
          e.status = "withdrawn";
          e.cancelledAt = Date.now();
          // The waiting list moves up, as a director's Remove does, even on a
          // cancelled event (#82), as 0011 says.
          promote(row.signup);
        }
        return json(200, mine(e));
      }
      if (rpc === "set_signup") {
        if (!row) return json(400, { message: "wrong key" });
        row.signup = { open: body.p_open, cap: body.p_cap, registrations: row.signup?.registrations ?? [], codes: row.signup?.codes ?? {} };
        promote(row.signup);
        return json(200, info(row));
      }
      if (rpc === "load_registrations") {
        const s = row?.signup;
        return json(200, { open: s?.open ?? false, cap: s?.cap ?? null, registrations: s?.registrations ?? [] });
      }
      if (rpc === "set_registration_status") {
        const registration = row?.signup?.registrations.find((e) => e.id === body.p_registration_id);
        if (!row?.signup || !registration) return json(400, { message: "no such registration" });
        registration.status = body.p_status;
        // A director's change is never a player's cancel.
        registration.cancelledAt = null;
        promote(row.signup);
        return json(200, null);
      }
      // register_player, and sign_up, which also hands back a code
      const result = register(row, {
        name: body.p_name,
        phone: body.p_phone,
        email: body.p_email,
        fargoId: body.p_fargo_id,
        fargoRating: body.p_fargo_rating,
        skill: body.p_skill,
      });
      if ("refused" in result) return json(400, { message: result.refused });
      if (rpc === "register_player") return json(200, { status: result.status });
      // sign_up: a phone already on the list gets no code (the app's
      // registerPlayer then adds that sign-ups here get private links).
      if (!result.registration) return json(200, { status: result.status });
      return json(200, { status: result.status, code: issueCode(row!, result.registration.id) });
    }
    // Team sign-up. Follows the same rules as packages/db/supabase/migrations/0226_team_signups.sql.
    if (rpc && TEAM_RPCS.includes(rpc)) {
      const body = request.postDataJSON();
      const row = db.get(body.p_event_id ?? body.p_id);
      // A function that raises answers with Postgres's code for it, as PostgREST does.
      const refuse = (message: string) => json(400, { code: "P0001", message });
      const directorOnly = rpc !== "team_signup_info" && rpc !== "register_team";
      if (directorOnly && !(row && row.key === body.p_key)) return refuse("wrong key");
      const isTeamEvent = row?.state.kind === "team";
      const spotsLeft = (r: Row) => Math.max(0, (r.state.maxTeams ?? 0) - (r.state.teams ?? []).filter((t) => t.secured).length);
      const byAge = (list: FakeTeamRequest[]) => [...list].sort((a, b) => a.at - b.at);
      const info = (r: Row) => {
        const s = r.teamSignup;
        if (!s || r.state.kind !== "team") return null;
        const waiting = byAge(s.requests).filter((x) => x.status === "new");
        return { open: s.open, name: r.state.name ?? "", date: r.state.date ?? "", spotsLeft: spotsLeft(r), requested: waiting.map((x) => x.teamName) };
      };
      // Teams on the board, requests waiting, and added requests the director has not saved since adding.
      const holders = (r: Row, skip?: string): TakenTeam[] => [
        ...(r.state.teams ?? []).map((t) => ({ name: t.name, players: t.players ?? [] })),
        ...(r.teamSignup?.requests ?? [])
          .filter((x) => x.id !== skip && (x.status === "new" || (x.status === "added" && (r.savedAt ?? 0) <= (x.statusAt ?? 0))))
          .map((x) => ({ name: x.teamName, players: x.players })),
      ];
      const conflict = (r: Row, team: TeamSignupInput, skip?: string) => teamSignupProblems(team, null, holders(r, skip)).find((p) => p.message.includes(" already "))?.message;

      if (rpc === "team_signup_info") return json(200, row ? info(row) : null);
      if (rpc === "set_team_signup") {
        if (!row || !isTeamEvent) return refuse("team sign-ups are for team events");
        row.teamSignup = { open: body.p_open, requests: row.teamSignup?.requests ?? [] };
        return json(200, info(row));
      }
      if (rpc === "load_team_requests") {
        const spots = row ? spotsLeft(row) : 0;
        let place = 0;
        const requests = byAge(row?.teamSignup?.requests ?? []).map((x): TeamRequest => {
          if (x.status === "new") place++;
          return { id: x.id, teamName: x.teamName, captainName: x.captainName, phone: x.phone, email: x.email, players: x.players, waitlist: x.status === "new" && place > spots, status: x.status, at: x.at };
        });
        return json(200, { open: row?.teamSignup?.open ?? false, requests });
      }
      if (rpc === "set_team_request_status") {
        const found = row?.teamSignup?.requests.find((x) => x.id === body.p_request_id);
        const to = body.p_status;
        if (!["new", "added", "declined"].includes(to)) return refuse("bad status");
        if (!row || !found) return refuse("no such request");
        if (found.status === to) return json(200, null);
        if (found.status === "added") return refuse("this team is already on your team list. To take it off, withdraw it in the Teams tab");
        if (found.status === "declined" && to === "added") return refuse("restore this request before adding the team");
        if (to === "new") {
          if (row.state.cancelled) return refuse("this event was cancelled");
          const taken = conflict(row, { teamName: found.teamName, captainName: found.captainName, captainPhone: found.phone, email: "", players: found.players }, found.id);
          if (taken) return refuse(taken);
        }
        found.status = to;
        found.statusAt = tick();
        return json(200, null);
      }
      // register_team
      const s = row?.teamSignup;
      if (!row || !s) return refuse("sign-ups are not open for this event");
      if (!s.open) return refuse("sign-ups are closed");
      if (row.state.cancelled) return refuse("this event was cancelled");
      const team: TeamSignupInput = { teamName: body.p_team_name, captainName: body.p_captain_name, captainPhone: body.p_captain_phone, email: body.p_email ?? "", players: body.p_players };
      const problems = teamSignupProblems(team, { teamSize: row.state.teamSize ?? 0, slCap: row.state.slCap ?? 0 });
      if (problems.length) return refuse(problems[0].message);
      const phone = trimPhone(String(body.p_captain_phone));
      const existing = s.requests.find((x) => phoneKey(x.phone) === phoneKey(phone));
      // Never the existing request's status: whoever typed the phone may not own it. A declined request is asked again.
      if (existing && existing.status !== "declined") return json(200, { status: "listed" });
      const open = s.requests.filter((x) => x.status !== "declined").length;
      if (open >= 200 || (!existing && s.requests.length >= 1000)) return refuse("this event has reached its sign-up limit");
      const taken = conflict(row, team, existing?.id);
      if (taken) return refuse(taken);
      const waitlist = spotsLeft(row) === 0;
      const fields = {
        teamName: cleanName(team.teamName),
        captainName: cleanName(team.captainName),
        phone,
        email: body.p_email,
        players: team.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
        waitlist,
        status: "new" as const,
        at: Date.now(),
        statusAt: tick(),
      };
      if (existing) Object.assign(existing, fields);
      else s.requests.push({ id: crypto.randomUUID(), ...fields });
      return json(200, { status: waitlist ? "waitlisted" : "requested" });
    }
    return json(404, { message: "not mocked" });
  });
}

/**
 * A new code for a new place on the list, as sign_up (0011) and the sign-up
 * route (0018's server_signup_code) give one; any older code for the same
 * sign-up stops working.
 */
function issueCode(row: Row, registrationId: string) {
  const code = crypto.randomUUID().replaceAll("-", "");
  const codes = Object.fromEntries(Object.entries(row.signup!.codes ?? {}).filter(([, id]) => id !== registrationId));
  row.signup!.codes = { ...codes, [code]: registrationId };
  return code;
}

/** Lets people off the waiting list, in line order, while spots are free (promote_waitlist). */
function promote(s: NonNullable<Row["signup"]>) {
  for (const e of s.registrations.filter((x) => x.status === "waitlisted").sort((a, b) => a.at - b.at)) {
    if (s.cap != null && s.registrations.filter((x) => x.status === "confirmed").length >= s.cap) break;
    e.status = "confirmed";
  }
}

/** What anyone may see about an event's sign-ups (signup_info, and the summary route). */
function info(r: Row) {
  const s = r.signup;
  if (!s) return null;
  const live = [...s.registrations].sort((a, b) => a.at - b.at);
  return {
    open: s.open,
    cap: s.cap,
    name: r.state.name ?? "",
    date: r.state.date ?? "",
    entryFee: r.state.entryFee ?? 0,
    started: r.state.status !== "setup",
    confirmed: live.filter((e) => e.status === "confirmed").map((e) => e.name),
    waitlisted: live.filter((e) => e.status === "waitlisted").length,
  };
}

type Typed = { name: string; phone: string; email: string | null; fargoId: string | null; fargoRating: number | null; skill: number | null };

/** Signs a player up by the rules register_player and the sign-up route share (decideSignup). Refusals in the database's words. */
function register(row: Row | undefined, p: Typed): { status: string; registration?: Registration } | { refused: string } {
  const s = row?.signup;
  if (!row || !s) return { refused: "sign-ups are not open for this event" };
  if (!s.open) return { refused: "sign-ups are closed" };
  if (row.state.cancelled) return { refused: "this event was cancelled" };
  if (row.state.status !== "setup") return { refused: "this tournament has already started" };
  const phone = trimPhone(String(p.phone));
  const existing = s.registrations.find((e) => phoneKey(e.phone) === phoneKey(phone));
  // Never the existing registration's status: whoever typed the phone may not own it.
  if (existing && existing.status !== "withdrawn") return { status: "listed" };
  const status = s.cap == null || s.registrations.filter((e) => e.status === "confirmed").length < s.cap ? "confirmed" : "waitlisted";
  const registration: Registration = {
    id: crypto.randomUUID(),
    playerId: existing?.playerId ?? crypto.randomUUID(),
    name: p.name,
    phone,
    email: p.email,
    fargoId: p.fargoId,
    fargoRating: p.fargoRating,
    skill: p.skill,
    status,
    at: Date.now(),
  };
  s.registrations = [...s.registrations.filter((e) => e !== existing), registration];
  return { status, registration };
}

/** The /api/v1 event routes, answered as the server answers them (packages/api/src/server/handle.ts). */
async function serve(context: BrowserContext, db: Db, opts: Options) {
  let signups = 0;
  await context.route(/\/api\/v1\/events\//, async (route) => {
    const request = route.request();
    if (opts.down?.()) return route.abort("connectionfailed");
    const url = new URL(request.url());
    opts.calls?.push(`${request.method()} ${url.pathname}`);
    const [, id, rest, registrationId] = /^\/api\/v1\/events\/([^/]+)(\/rev|\/signup|\/signup-settings|\/signups(?:\/([^/]+))?)?$/.exec(url.pathname) ?? [];
    const json = (status: number, body: unknown, cache = "no-store") =>
      route.fulfill({ status, headers: { "content-type": "application/json", "cache-control": cache }, body: JSON.stringify(body) });
    const error = (status: number, code: string, extra: object = {}) => json(status, { error: { code, message: `the ${code} message`, requestId: "req_e2e", fields: [], ...extra } });
    const key = /^bearer (.+)$/i.exec(request.headers()["authorization"] ?? "")?.[1] ?? null;
    const row = id ? db.get(id) : undefined;

    if (request.method() === "GET" && rest === "/rev") return json(200, { data: { rev: row?.rev ?? null } }, "public, max-age=0, s-maxage=2");
    if (request.method() === "GET" && rest === "/signup") return json(200, { data: row ? info(row) : null });
    if (request.method() === "POST" && rest === "/signups") {
      if (opts.signupsBeforeLimit !== undefined && signups >= opts.signupsBeforeLimit) {
        return json(429, {
          error: {
            code: "rate-limited",
            message: "Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 7 minutes.",
            requestId: "req_e2e",
            fields: [],
          },
        });
      }
      signups++;
      const p = request.postDataJSON() as { name: string; phone: string; email: string; fargoId: string; fargoRating: number | null; skill: number | null };
      const result = register(row, { ...p, email: p.email.trim() || null, fargoId: p.fargoId.trim() || null });
      if ("refused" in result) {
        const message = `${result.refused[0].toUpperCase()}${result.refused.slice(1)}.`;
        return json(422, { error: { code: "refused", message, requestId: "req_e2e", fields: [] } });
      }
      // A new place on the list carries its private code, as sign_up's answer does (0018).
      // A phone already on the list: no code, and word that sign-ups here get private links (0018 is in).
      if (!result.registration) return json(200, { data: { status: result.status, privateLinks: true } });
      return json(200, { data: { status: result.status, code: issueCode(row!, result.registration.id) } });
    }
    // The director's side of sign-ups (slice 4): the key first, then the change, with promotion as promote_waitlist.
    const director =
      (request.method() === "GET" && rest === "/signups") ||
      (request.method() === "PUT" && rest === "/signup-settings") ||
      (request.method() === "PATCH" && registrationId !== undefined);
    if (director) {
      if (!key || key.length < 16) return error(401, "no-key");
      if (!row || row.key !== key) {
        if (opts.wrongKeyBlocked) {
          const message = "Too many wrong director keys were tried for this event from this connection. Try again in 5 minutes.";
          return error(429, "rate-limited", { message });
        }
        return error(403, "wrong-key");
      }
      if (request.method() === "GET") {
        const s = row.signup;
        // Every sign-up in line order, with when a player cancelled their own (cancelledAt), as load_registrations.
        const registrations = [...(s?.registrations ?? [])].sort((a, b) => a.at - b.at).map((e) => ({ ...e, cancelledAt: e.cancelledAt ?? null }));
        return json(200, { data: { open: s?.open ?? false, cap: s?.cap ?? null, registrations } });
      }
      if (request.method() === "PUT") {
        const { open, cap } = request.postDataJSON() as { open: boolean; cap: number | null };
        row.signup = { open, cap, registrations: row.signup?.registrations ?? [], codes: row.signup?.codes ?? {} };
        promote(row.signup);
        return json(200, { data: info(row) });
      }
      const registration = row.signup?.registrations.find((e) => e.id === registrationId);
      if (!row.signup || !registration) return error(404, "not-found", { fields: [{ path: "registrationId", message: "There is no such sign-up for this event." }] });
      registration.status = (request.postDataJSON() as { status: Registration["status"] }).status;
      // A director's change is never a player's cancel (0011's stamp_withdrawal).
      registration.cancelledAt = null;
      promote(row.signup);
      return json(200, { data: null });
    }
    if (rest) return error(404, "not-found");
    if (request.method() === "GET" && id) {
      if (opts.loadUnavailable) return error(503, "unavailable");
      if (!key || key.length < 16) return error(401, "no-key");
      if (!row || row.key !== key) return error(403, "wrong-key");
      return json(200, row.priv ? { data: { event: row.priv, rev: row.rev, exactPrivate: true } } : { data: { event: null, rev: row.rev, unusable: "no-director-copy" } });
    }
    if (request.method() === "PUT" && id) {
      if (!key || key.length < 16) return error(401, "no-key");
      const { event, baseRev } = request.postDataJSON() as { event: Tournament | TeamEvent; baseRev: number };
      if (row && row.key !== key) return error(403, "wrong-key");
      if (row && baseRev !== row.rev) return error(409, "stale", { rev: row.rev });
      const state = ("kind" in event && event.kind === "team" ? toPublicTeamEvent(event as TeamEvent) : toPublicTournament(event as Tournament)) as unknown as Row["state"];
      const rev = (row?.rev ?? 0) + 1;
      db.set(id, { ...row, key, state, priv: event, rev, savedAt: tick() });
      return json(200, { data: { rev } });
    }
    return error(404, "not-found");
  });
}
