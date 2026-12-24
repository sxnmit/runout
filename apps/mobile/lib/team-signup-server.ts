// DMS8 team sign-up calls (contract: apps/mobile/tests/dms8-contract.md, part B). The same five
// database functions the web calls (0226_team_signups.sql: team_signup_info, register_team,
// set_team_signup, load_team_requests, set_team_request_status, through apps/events/lib/signup-api.ts
// and @runout/api's team-signups.ts). Team sign-up has no /api/v1 route yet (decision 0039, D-T04),
// and the app may not import @runout/api's database actions or a Supabase client (eslint.config.mjs),
// so this calls them the way lib/my-signups-remote.ts calls my_signup: plain REST to
// <project>/rest/v1/rpc/<function> with the publishable key. When routes land, only this file changes.
// The director key goes only into p_key in a body; a captain's phone and email only into
// register_team's body. Nothing here keeps or logs what it sends or gets back.
// Test-first stubs: the Builder fills these in.

import type { TeamRequest, TeamRequestStatus, TeamSignupInput } from "@runout/domain/team-signup";
import type { Config } from "./public-event.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS8: ${name} is not built yet`);
};

/** @runout/api's TeamSignupInfo: what anyone with the event's link may see. Team names only. */
export type TeamSignupInfo = { open: boolean; name: string; date: string; spotsLeft: number; requested: string[] };
/** @runout/api's TeamSignupAdmin: the director's view, with captains' phones and emails. */
export type TeamSignupAdmin = { open: boolean; requests: TeamRequest[] };
/** @runout/api's TeamSignupReply. "listed": this phone has already asked (never how that went). */
export type TeamSignupReply = { status: "requested" | "waitlisted" | "listed" };

/** How a call ended: the kinds the web's signup-api.ts and @runout/api's refusal() tell apart. */
export type TeamCallResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "unreachable" | "not-set-up" | "not-director" | "not-connected" | "refused"; message: string };

/** The web's words (apps/events/lib/signup-api.ts and packages/api/src/db.ts). */
export const TEAM_UNREACHABLE = "";
export const TEAM_NOT_SET_UP = "";
export const TEAM_NOT_CONNECTED = "";
export const TEAM_WRONG_KEY = "";
/** packages/api/src/team-signups.ts's words. */
export const NO_SUCH_EVENT = "";
export const NO_SUCH_REQUEST = "";

export type TeamSignupServer = {
  info(id: string): Promise<TeamCallResult<TeamSignupInfo | null>>;
  register(id: string, team: TeamSignupInput): Promise<TeamCallResult<TeamSignupReply>>;
  requests(id: string, key: string): Promise<TeamCallResult<TeamSignupAdmin>>;
  setOpen(id: string, key: string, open: boolean): Promise<TeamCallResult<TeamSignupInfo>>;
  setStatus(id: string, key: string, requestId: string, status: TeamRequestStatus): Promise<TeamCallResult<null>>;
};

/** How long one call may take (lib/my-signups-remote.ts's REQUEST_TIMEOUT_MS). */
export const TEAM_CALL_TIMEOUT_MS = 0;

/** `config` null (no database in this build): every call answers not-connected and sends nothing. */
export function createTeamSignupServer(opts: { config: Config | null; request?: typeof fetch; timeoutMs?: number }): TeamSignupServer {
  void opts;
  return notBuilt("createTeamSignupServer");
}
