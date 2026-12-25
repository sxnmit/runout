// Stand-ins for the DMS8 tests (tests/dms8-*.test.ts). Not a test file itself.
// fakeTeamDb answers PostgREST's /rest/v1/rpc/<function> calls for the five team sign-up
// functions of packages/db/supabase/migrations/0226_team_signups.sql (and, as `route`, the app
// server's team request correction route over 0230's server_team_request_edit), in the order and with the
// words that file raises them, so the phone's plain REST calls (lib/team-signup-server.ts) and
// everything built on them are tested against the same answers the database gives.
// Simplification, said once: team_holders' "added and not saved since" rows count only while
// the board doesn't show their team yet; the limits of 200 and 1000 rows are left out.

import { cleanName, phoneKey } from "@runout/domain/signup";
import { teamSl, type PublicTeamEvent } from "@runout/domain/teams";
import type { TeamRequestStatus, TeamSignupInput } from "@runout/domain/team-signup";
import type { Config } from "../lib/public-event.ts";

export const CONFIG: Config = { url: "https://dms8-project.supabase.test", key: "sb_publishable_dms8_not_a_secret" };
/** The app's server, for the one team route (a director's correction of a request). */
export const ORIGIN = "https://server.test";

let captains = 0;
/**
 * A captain's request as the public form sends it. The phone and email are distinctive, so a
 * search of logs, storage or other calls finds them.
 */
export function captain(teamName: string, players: [string, number][], extra: Partial<TeamSignupInput> = {}): TeamSignupInput {
  const n = ++captains;
  return {
    teamName,
    captainName: `${players[0]?.[0] ?? "Cap"} Captain`,
    captainPhone: `(905) 41${n % 10}-${String(7000 + n).padStart(4, "0")}`,
    email: `dms8.captain.${n}@example.test`,
    players: players.map(([name, sl]) => ({ name, sl })),
    ...extra,
  };
}

/** Everything private in these requests, to search a string for. */
export const captainBits = (cs: TeamSignupInput[]) => cs.flatMap((c) => [c.captainPhone, c.email].filter((x) => x !== ""));

type Req = {
  id: string;
  teamName: string;
  captainName: string;
  phone: string;
  phoneKey: string;
  email: string | null;
  players: { name: string; sl: number }[];
  status: TeamRequestStatus;
  createdAt: number;
};

type Ev = {
  key: string;
  /** The published copy the database holds (tournaments.state), read each time. */
  board: () => PublicTeamEvent | Record<string, unknown> | null;
  settings: { open: boolean } | null;
  requests: Req[];
};

export type RpcCall = { fn: string; url: string; method: string; headers: Record<string, string>; body: string; args: Record<string, unknown> };

const lower = (s: string) => cleanName(s).toLowerCase();

class Raise extends Error {}

/**
 * The database behind the phone. `mode`: "up"; "down" (the request never arrives: fetch throws);
 * "no-script" (PostgREST's PGRST202, the migration hasn't run); "stall" (no answer until the
 * request is stopped). `loseNextReply`: the next call is carried out, then its answer is lost.
 */
export function fakeTeamDb(config: Config = CONFIG) {
  const events = new Map<string, Ev>();
  const calls: RpcCall[] = [];
  const state = { mode: "up" as "up" | "down" | "no-script" | "stall", loseNextReply: false };
  let clock = 1_766_600_000_000;
  let ids = 0;

  const spotsLeft = (b: Record<string, unknown> | null): number => {
    if (!b) return 0;
    const max = typeof b.maxTeams === "number" ? b.maxTeams : 0;
    const teams = Array.isArray(b.teams) ? (b.teams as { secured?: unknown }[]) : [];
    return Math.max(0, max - teams.filter((t) => t && t.secured === true).length);
  };
  const boardOf = (ev: Ev) => ev.board() as (Record<string, unknown> & Partial<PublicTeamEvent>) | null;
  const holders = (ev: Ev, skip: string | null) => {
    const b = boardOf(ev);
    const onBoard = (Array.isArray(b?.teams) ? b.teams : []).map((t) => ({ team: cleanName(t.name), players: t.players }));
    const boardNames = new Set(onBoard.map((h) => lower(h.team)));
    const asking = ev.requests
      .filter((r) => r.id !== skip && (r.status === "new" || (r.status === "added" && !boardNames.has(lower(r.teamName)))))
      .map((r) => ({ team: r.teamName, players: r.players }));
    return [...onBoard, ...asking];
  };
  const conflict = (ev: Ev, team: string, players: { name: string }[], skip: string | null): string | null => {
    const hs = holders(ev, skip);
    if (hs.some((h) => lower(h.team) === lower(team))) return "another team already has that name";
    for (const p of players) {
      const h = hs.find((x) => x.players.some((q) => lower(q.name) === lower(p.name)));
      if (h) return `${p.name} is already on ${h.team}`;
    }
    return null;
  };
  const info = (id: string, ev: Ev) => {
    const b = boardOf(ev);
    if (!ev.settings || !b || b.kind !== "team") return null;
    return {
      open: ev.settings.open,
      name: String(b.name ?? ""),
      date: String(b.date ?? ""),
      spotsLeft: spotsLeft(b),
      requested: ev.requests.filter((r) => r.status === "new").sort((a, c) => a.createdAt - c.createdAt).map((r) => r.teamName),
    };
  };
  const director = (ev: Ev | undefined, key: unknown) => {
    if (!ev || ev.key !== key) throw new Raise("wrong key");
  };

  const functions: Record<string, (args: Record<string, unknown>) => unknown> = {
    team_signup_info(a) {
      const ev = events.get(String(a.p_event_id));
      return ev ? info(String(a.p_event_id), ev) : null;
    },
    register_team(a) {
      const ev = events.get(String(a.p_event_id));
      if (!ev) throw new Raise("no such event");
      const team = cleanName(String(a.p_team_name ?? ""));
      const captainName = cleanName(String(a.p_captain_name ?? ""));
      const phone = String(a.p_captain_phone ?? "").trim();
      const email = String(a.p_email ?? "").trim() || null;
      if (!team) throw new Raise("enter your team's name");
      if (!captainName) throw new Raise("enter the captain's name");
      if (phone.replace(/\D/g, "").length < 7) throw new Raise("enter a phone number the host can reach the captain on");
      if (!ev.settings) throw new Raise("sign-ups are not open for this event");
      if (!ev.settings.open) throw new Raise("sign-ups are closed");
      const b = boardOf(ev);
      if (b?.cancelled && typeof b.cancelled === "object") throw new Raise("this event was cancelled");
      if (!b || b.kind !== "team") throw new Raise("this event does not take team sign-ups");
      const players = (Array.isArray(a.p_players) ? a.p_players : []) as { name: string; sl: number }[];
      if (players.length !== b.teamSize) throw new Raise(`a team needs exactly ${b.teamSize} players`);
      const seen = new Set<string>();
      players.forEach((p, i) => {
        if (!cleanName(p.name)) throw new Raise(`player ${i + 1} needs a name`);
        if (!Number.isInteger(p.sl) || p.sl < 1 || p.sl > 9) throw new Raise(`player ${i + 1} needs a skill level from 1 to 9`);
        if (seen.has(lower(p.name))) throw new Raise(`${cleanName(p.name)} is listed twice`);
        seen.add(lower(p.name));
      });
      const total = teamSl({ players });
      if (typeof b.slCap === "number" && total > b.slCap) throw new Raise(`combined skill level is ${total}. The cap is ${b.slCap}`);
      const existing = ev.requests.find((r) => r.phoneKey === phoneKey(phone)) ?? null;
      if (existing && existing.status !== "declined") return { status: "listed" };
      const problem = conflict(ev, team, players, existing?.id ?? null);
      if (problem) throw new Raise(problem);
      const waitlist = spotsLeft(b) === 0;
      clock += 1000;
      const row: Req = {
        id: existing?.id ?? `8d000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
        teamName: team,
        captainName,
        phone,
        phoneKey: phoneKey(phone),
        email,
        players: players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
        status: "new",
        createdAt: clock,
      };
      if (existing) Object.assign(existing, row);
      else ev.requests.push(row);
      return { status: waitlist ? "waitlisted" : "requested" };
    },
    set_team_signup(a) {
      const ev = events.get(String(a.p_id));
      director(ev, a.p_key);
      const e = ev as Ev;
      if (boardOf(e)?.kind !== "team") throw new Raise("team sign-ups are for team events");
      e.settings = { open: a.p_open === true };
      return info(String(a.p_id), e);
    },
    load_team_requests(a) {
      const ev = events.get(String(a.p_id));
      director(ev, a.p_key);
      const e = ev as Ev;
      const spots = spotsLeft(boardOf(e));
      const ordered = [...e.requests].sort((x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1));
      let place = 0;
      return {
        open: e.settings?.open ?? false,
        requests: ordered.map((r) => {
          if (r.status === "new") place++;
          return {
            id: r.id,
            teamName: r.teamName,
            captainName: r.captainName,
            phone: r.phone,
            email: r.email,
            players: r.players,
            waitlist: r.status === "new" && place > spots,
            status: r.status,
            at: r.createdAt,
          };
        }),
      };
    },
    set_team_request_status(a) {
      const ev = events.get(String(a.p_id));
      director(ev, a.p_key);
      const e = ev as Ev;
      const status = a.p_status;
      if (status !== "new" && status !== "added" && status !== "declined") throw new Raise("bad status");
      const r = e.requests.find((x) => x.id === a.p_request_id);
      if (!r) throw new Raise("no such request");
      if (r.status === status) return null;
      if (r.status === "added") throw new Raise("this team is already on your team list. To take it off, withdraw it in the Teams tab");
      if (r.status === "declined" && status === "added") throw new Raise("restore this request before adding the team");
      if (status === "new") {
        const b = boardOf(e);
        if (b?.cancelled && typeof b.cancelled === "object") throw new Raise("this event was cancelled");
        const problem = conflict(e, r.teamName, r.players, r.id);
        if (problem) throw new Raise(problem);
      }
      r.status = status;
      return null;
    },
  };

  // As the route PUT /api/v1/events/:id/team-requests/:requestId/details and 0230's
  // server_team_request_edit: checked again, one request per phone, a new one against the other teams.
  const editRequest = (a: Record<string, unknown>) => {
    const ev = events.get(String(a.p_id));
    director(ev, a.p_key);
    const e = ev as Ev;
    const team = cleanName(String(a.p_team_name ?? ""));
    const captainName = cleanName(String(a.p_captain_name ?? ""));
    const phone = String(a.p_captain_phone ?? "").trim();
    const email = String(a.p_email ?? "").trim() || null;
    if (!team) throw new Raise("enter your team's name");
    if (!captainName) throw new Raise("enter the captain's name");
    if (phone.replace(/\D/g, "").length < 7) throw new Raise("enter a phone number the host can reach the captain on");
    const r = e.requests.find((x) => x.id === a.p_request_id);
    if (!r) throw new Raise("no such request");
    if (r.status === "added") throw new Raise("this team is already on your team list. To change its details, edit it in the Teams tab");
    const b = boardOf(e);
    const players = (Array.isArray(a.p_players) ? a.p_players : []) as { name: string; sl: number }[];
    if (players.length !== b?.teamSize) throw new Raise(`a team needs exactly ${b?.teamSize} players`);
    if (e.requests.some((x) => x.id !== r.id && x.phoneKey === phoneKey(phone))) throw new Raise("another team request for this event already has that phone");
    if (r.status === "new") {
      const problem = conflict(e, team, players, r.id);
      if (problem) throw new Raise(problem);
    }
    const next = { teamName: team, captainName, phone, phoneKey: phoneKey(phone), email, players: players.map((p) => ({ name: cleanName(p.name), sl: p.sl })) };
    const fields = [
      r.teamName !== next.teamName && "teamName",
      r.captainName !== next.captainName && "captainName",
      r.phone !== next.phone && "phone",
      r.email !== next.email && "email",
      JSON.stringify(r.players) !== JSON.stringify(next.players) && "players",
    ].filter(Boolean);
    Object.assign(r, next);
    return { fields };
  };

  const json = (status: number, body: unknown) =>
    status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const request = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init.body === "string" ? init.body : "";
    let args: Record<string, unknown> = {};
    try {
      args = body ? (JSON.parse(body) as Record<string, unknown>) : {};
    } catch {
      args = {};
    }
    const fn = url.startsWith(`${config.url}/rest/v1/rpc/`) ? url.slice(`${config.url}/rest/v1/rpc/`.length) : "";
    calls.push({ fn, url, method: init.method ?? "GET", headers, body, args });
    await new Promise((done) => setImmediate(done));
    if (state.mode === "down") throw new TypeError("Network request failed");
    if (state.mode === "stall") {
      return new Promise<Response>((_, reject) => {
        const stop = () => reject(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }));
        if (init.signal?.aborted) stop();
        init.signal?.addEventListener("abort", stop);
      });
    }
    if (state.mode === "no-script") return json(404, { code: "PGRST202", message: `Could not find the function public.${fn}` });
    if (headers.apikey !== config.key || (init.method ?? "GET") !== "POST") return json(401, { message: "No API key found in request" });
    const run = functions[fn];
    if (!run) return json(404, { code: "PGRST202", message: `Could not find the function public.${fn}` });
    let answer: Response;
    try {
      const data = run(args);
      answer = data === null && fn === "set_team_request_status" ? json(204, null) : json(200, data);
    } catch (err) {
      if (!(err instanceof Raise)) throw err;
      answer = json(400, { code: "P0001", message: err.message, details: null, hint: null });
    }
    if (state.loseNextReply) {
      state.loseNextReply = false;
      throw new TypeError("Network request failed");
    }
    return answer;
  }) as typeof fetch;

  /** The app's server for the one team route (lib/team-signup-server.ts's edit): answers as handle.ts does. */
  const route = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init.body === "string" ? init.body : "";
    let args: Record<string, unknown> = {};
    try {
      args = body ? (JSON.parse(body) as Record<string, unknown>) : {};
    } catch {
      args = {};
    }
    calls.push({ fn: "route", url, method: init.method ?? "GET", headers, body, args });
    await new Promise((done) => setImmediate(done));
    if (state.mode === "down") throw new TypeError("Network request failed");
    const m = /^https:\/\/server\.test\/api\/v1\/events\/([^/]+)\/team-requests\/([^/]+)\/details$/.exec(url);
    if (!m || init.method !== "PUT") return json(404, { error: { code: "not-found", message: "No such route.", fields: [] } });
    const key = (headers.authorization ?? "").replace(/^Bearer /, "");
    const ev = events.get(decodeURIComponent(m[1]));
    if (!ev || ev.key !== key) return json(403, { error: { code: "wrong-key", message: "That is not the director key for this event.", fields: [] } });
    try {
      const data = editRequest({
        p_id: decodeURIComponent(m[1]),
        p_key: key,
        p_request_id: decodeURIComponent(m[2]),
        p_team_name: args.teamName,
        p_captain_name: args.captainName,
        p_captain_phone: args.captainPhone,
        p_email: args.email,
        p_players: args.players,
      });
      return json(200, { data });
    } catch (err) {
      if (!(err instanceof Raise)) throw err;
      if (err.message === "no such request") {
        const message = "There is no such team request for this event.";
        return json(404, { error: { code: "not-found", message, fields: [{ path: "requestId", message }] } });
      }
      const message = err.message.charAt(0).toUpperCase() + err.message.slice(1) + (/[.!?]$/.test(err.message) ? "" : ".");
      return json(422, { error: { code: "refused", message, fields: [] } });
    }
  }) as typeof fetch;

  return {
    request,
    route,
    calls,
    state,
    /** An event the database holds: its key, its published copy, and its team sign-up setting (null: never opened). */
    seed(id: string, key: string, board: Ev["board"], settings: { open: boolean } | null = { open: true }) {
      events.set(id, { key, board, settings, requests: [] });
    },
    /** A captain asks from the web page (or another phone), straight into the database. */
    ask(id: string, team: TeamSignupInput): unknown {
      return functions.register_team({
        p_event_id: id,
        p_team_name: team.teamName,
        p_captain_name: team.captainName,
        p_captain_phone: team.captainPhone,
        p_email: team.email || null,
        p_players: team.players,
      });
    },
    requests: (id: string) => (events.get(id)?.requests ?? []).map((r) => ({ ...r })),
    settingsOf: (id: string) => events.get(id)?.settings ?? null,
    /** The calls to one function. */
    of: (fn: string) => calls.filter((c) => c.fn === fn),
  };
}

/** Lets every queued promise and setImmediate run. */
export async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done));
}
