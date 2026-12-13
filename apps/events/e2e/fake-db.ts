import type { BrowserContext } from "@playwright/test";
import { phoneKey, trimPhone, type Registration } from "@runout/domain/signup";
import { checkTeamSignup, type TeamRequest } from "@runout/domain/team-signup";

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
    // A team event's public copy.
    kind?: string;
    maxTeams?: number;
    teamSize?: number;
    slCap?: number;
    teams?: { name: string; secured?: boolean }[];
  };
  priv: unknown;
  rev: number;
  /** Set once the director has opened sign-ups, as the database does with signup_settings. */
  signup?: { open: boolean; cap: number | null; registrations: Registration[] };
  /** Set once the director of a team event has opened sign-ups, as the database does with team_signup_settings. */
  teamSignup?: { open: boolean; requests: TeamRequest[] };
};
export type Db = Map<string, Row>;
export type Options = {
  down?: () => boolean;
  /** Behave like a database where the script has not been re-run since revisions were added. */
  beforeRevisions?: boolean;
};

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const NO_SUCH_FUNCTION = { code: "PGRST202", message: "Could not find the function" };
const NO_SUCH_COLUMN = { code: "42703", message: "column tournaments.rev does not exist" };

export async function connect(context: BrowserContext, db: Db, opts: Options = {}) {
  await context.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (opts.down?.()) return route.abort("connectionfailed");
    const url = new URL(request.url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

    if (url.pathname.endsWith("/rpc/save_tournament")) {
      const body = request.postDataJSON();
      const { p_id, p_key, p_state, p_private } = body;
      const sendsRevision = "p_base_rev" in body;
      if (sendsRevision && opts.beforeRevisions) return json(404, NO_SUCH_FUNCTION);
      const row = db.get(p_id);
      if (row && row.key !== p_key) return json(400, { message: "wrong key" });
      const stale = row && (sendsRevision ? body.p_base_rev !== row.rev : p_state.updatedAt < row.state.updatedAt);
      if (stale) return json(200, opts.beforeRevisions ? null : { status: "stale", rev: row.rev });
      const rev = (row?.rev ?? 0) + 1;
      // Sign-ups live in their own tables, so a save of the event keeps them.
      db.set(p_id, { ...row, key: p_key, state: p_state, priv: p_private, rev });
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
    // Player sign-up. Follows the same rules as packages/db/supabase/migrations/0002_signups.sql.
    const rpc = url.pathname.split("/rpc/")[1];
    if (rpc && ["signup_info", "register_player", "set_signup", "load_registrations", "set_registration_status"].includes(rpc)) {
      const body = request.postDataJSON();
      const row = db.get(body.p_event_id ?? body.p_id);
      const directorOnly = rpc !== "signup_info" && rpc !== "register_player";
      if (directorOnly && !(row && row.key === body.p_key)) return json(400, { message: "wrong key" });
      const promote = (s: NonNullable<Row["signup"]>) => {
        for (const e of s.registrations.filter((x) => x.status === "waitlisted").sort((a, b) => a.at - b.at)) {
          if (s.cap != null && s.registrations.filter((x) => x.status === "confirmed").length >= s.cap) break;
          e.status = "confirmed";
        }
      };
      const info = (r: Row) => {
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
      };
      if (rpc === "signup_info") return json(200, row ? info(row) : null);
      if (rpc === "set_signup") {
        if (!row) return json(400, { message: "wrong key" });
        row.signup = { open: body.p_open, cap: body.p_cap, registrations: row.signup?.registrations ?? [] };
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
        promote(row.signup);
        return json(200, null);
      }
      // register_player
      const s = row?.signup;
      if (!row || !s) return json(400, { message: "sign-ups are not open for this event" });
      if (!s.open) return json(400, { message: "sign-ups are closed" });
      if (row.state.status !== "setup") return json(400, { message: "this tournament has already started" });
      const phone = trimPhone(String(body.p_phone));
      const existing = s.registrations.find((e) => phoneKey(e.phone) === phoneKey(phone));
      // Never the existing registration's status: whoever typed the phone may not own it.
      if (existing && existing.status !== "withdrawn") return json(200, { status: "listed" });
      const status = s.cap == null || s.registrations.filter((e) => e.status === "confirmed").length < s.cap ? "confirmed" : "waitlisted";
      const registration: Registration = {
        id: crypto.randomUUID(),
        playerId: existing?.playerId ?? crypto.randomUUID(),
        name: body.p_name,
        phone,
        email: body.p_email,
        fargoId: body.p_fargo_id,
        fargoRating: body.p_fargo_rating,
        skill: body.p_skill,
        status,
        at: Date.now(),
      };
      s.registrations = [...s.registrations.filter((e) => e !== existing), registration];
      return json(200, { status });
    }
    // Team sign-up. Follows the same rules as packages/db/supabase/migrations/0009_team_signups.sql.
    if (rpc && ["team_signup_info", "register_team", "set_team_signup", "load_team_requests", "set_team_request_status"].includes(rpc)) {
      const body = request.postDataJSON();
      const row = db.get(body.p_event_id ?? body.p_id);
      const directorOnly = rpc !== "team_signup_info" && rpc !== "register_team";
      if (directorOnly && !(row && row.key === body.p_key)) return json(400, { message: "wrong key" });
      const isTeamEvent = row?.state.kind === "team";
      const spotsLeft = (r: Row) => Math.max(0, (r.state.maxTeams ?? 0) - (r.state.teams ?? []).filter((t) => t.secured).length);
      const info = (r: Row) => {
        const s = r.teamSignup;
        if (!s || r.state.kind !== "team") return null;
        const waiting = [...s.requests].filter((x) => x.status === "new").sort((a, b) => a.at - b.at);
        return { open: s.open, name: r.state.name ?? "", date: r.state.date ?? "", spotsLeft: spotsLeft(r), requested: waiting.map((x) => x.teamName) };
      };
      if (rpc === "team_signup_info") return json(200, row ? info(row) : null);
      if (rpc === "set_team_signup") {
        if (!row || !isTeamEvent) return json(400, { message: "team sign-ups are for team events" });
        row.teamSignup = { open: body.p_open, requests: row.teamSignup?.requests ?? [] };
        return json(200, info(row));
      }
      if (rpc === "load_team_requests") return json(200, { open: row?.teamSignup?.open ?? false, requests: row?.teamSignup?.requests ?? [] });
      if (rpc === "set_team_request_status") {
        const found = row?.teamSignup?.requests.find((x) => x.id === body.p_request_id);
        if (!found) return json(400, { message: "no such request" });
        found.status = body.p_status;
        return json(200, null);
      }
      // register_team
      const s = row?.teamSignup;
      if (!row || !s) return json(400, { message: "sign-ups are not open for this event" });
      if (!s.open) return json(400, { message: "sign-ups are closed" });
      const team = { teamName: body.p_team_name, captainName: body.p_captain_name, captainPhone: body.p_captain_phone, email: body.p_email ?? "", players: body.p_players };
      const problems = checkTeamSignup(team, { teamSize: row.state.teamSize ?? 0, slCap: row.state.slCap ?? 0 });
      if (problems.length) return json(400, { message: problems[0] });
      const phone = trimPhone(String(body.p_captain_phone));
      if (s.requests.some((x) => phoneKey(x.phone) === phoneKey(phone))) return json(200, { status: "listed" });
      const name = String(body.p_team_name).trim().toLowerCase();
      const taken = (row.state.teams ?? []).some((t) => t.name.trim().toLowerCase() === name) || s.requests.some((x) => x.status !== "declined" && x.teamName.toLowerCase() === name);
      if (taken) return json(400, { message: "another team already has that name" });
      const waitlist = spotsLeft(row) === 0;
      s.requests.push({
        id: crypto.randomUUID(),
        teamName: String(body.p_team_name).trim(),
        captainName: body.p_captain_name,
        phone,
        email: body.p_email,
        players: body.p_players,
        waitlist,
        status: "new",
        at: Date.now(),
      });
      return json(200, { status: waitlist ? "waitlisted" : "requested" });
    }
    return json(404, { message: "not mocked" });
  });
}

