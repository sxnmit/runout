"use client";

// The calls behind player and team sign-up. The rules are in packages/domain/src/signup.ts and
// team-signup.ts; this only sends and receives. Every player sign-up call goes through the server's
// routes (logic migration slices 3B and 4, docs/decisions/0006-logic-in-repo.md): the public page's
// summary and sign-up, and the director's list, settings and status changes. Each falls back to its
// database function (signup_info, register_player, load_registrations, set_signup,
// set_registration_status) only when the server says its routes are off here, and then the server
// path rests for 10 minutes (pauseServer).
// A player's own sign-up (see it, cancel it, with its private code: my_signup and cancel_signup in
// 0011_signup_codes.sql) has no server route yet: that is slice 8 of the plan, so it calls the
// database functions directly. The private code itself comes back with the sign-up on either path:
// the server's route issues it through 0018_server_signup_codes.sql, sign_up through 0011.
// Team sign-up (0226_team_signups.sql: team_signup_info, register_team, set_team_signup,
// load_team_requests, set_team_request_status) has no server route yet either, so it calls its
// database functions directly too, through @runout/api's team-signups.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cancelSignup,
  isId,
  loadTeamRequests,
  mySignup,
  readPublicEvent,
  registerPlayer,
  registerTeam as registerTeamAction,
  setTeamRequestStatus as setTeamRequestStatusAction,
  setTeamSignup,
  signupInfo,
  teamSignupInfo,
  type Db,
  type MySignup,
  type Result as ApiResult,
  type SignupAdmin,
  type SignupInfo,
  type SignupReply,
  type TeamSignupAdmin,
  type TeamSignupInfo,
  type TeamSignupReply,
} from "@runout/api";
import {
  claimCodeOnServer,
  claimUndoOnServer,
  registrationStatusOnServer,
  signupDetailsOnServer,
  teamRequestDetailsOnServer,
  signUpOnServer,
  signupSettingsOnServer,
  signupSummaryFromServer,
  signupsFromServer,
  type ServerSignupChange,
} from "@runout/api/client";
import { cloud, pauseServer, serverOn } from "./store";
import { NOT_DIRECTOR, refusal } from "./director-refusal";
import type { RegistrationStatus, SignupDetails, SignupInput } from "@runout/domain/signup";
import type { ClaimCodeReply, ClaimUndoReply, SignupDetailsReply, TeamRequestDetailsReply } from "@runout/api/contract";
import type { TeamRequestStatus, TeamSignupInput } from "@runout/domain/team-signup";
import type { Cancelled } from "@runout/domain/lifecycle";
import type { PublicTournament } from "@runout/domain/engine";
import type { PublicStatus } from "@runout/domain/my-signups";

export type { MySignup, SignupAdmin, SignupInfo, SignupReply, TeamSignupAdmin, TeamSignupInfo, TeamSignupReply };

/** `notDirector`: this device's key is not the event's, so asking again will get the same answer. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; scriptMissing?: boolean; notDirector?: boolean };

const NOT_CONNECTED = "The database is not connected.";
const NOT_SET_UP = "Sign-ups are not set up on the database yet.";
const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
// PostgREST's code for "no function with these arguments": the database script has not been run.
const NO_SUCH_FUNCTION = "PGRST202";

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

async function call<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  try {
    const { data, error } = await c.rpc(fn, args);
    if (error) {
      if (error.code === NO_SUCH_FUNCTION) return { ok: false, error: NOT_SET_UP, scriptMissing: true };
      return error.message === "wrong key" ? { ok: false, error: NOT_DIRECTOR, notDirector: true } : { ok: false, error: sentence(error.message) };
    }
    return { ok: true, value: data as T };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

/** The Supabase client as @runout/api's Db. */
const asDb = (c: SupabaseClient): Db => ({
  rpc: (fn, args) => c.rpc(fn, args),
  publicEvent: (id) => c.from("tournaments").select("state, rev").eq("id", id).maybeSingle(),
});

/** Runs a @runout/api action on the Supabase client and words its refusal for this app. */
async function viaApi<T>(action: (db: Db) => Promise<ApiResult<T>>): Promise<Result<T>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  const result = await action(asDb(c));
  if (result.ok) return result;
  return result.reason === "not-set-up" ? { ok: false, error: NOT_SET_UP, scriptMissing: true } : { ok: false, error: result.error };
}

/**
 * Whether the event behind a register link was called off or deleted, read
 * from its public copy. "unknown" when that can't be told (not published yet,
 * no connection): the sign-up settings then decide what the page shows.
 */
export type Standing = { kind: "open" } | { kind: "cancelled"; cancelled: Cancelled } | { kind: "finished" } | { kind: "deleted" } | { kind: "unknown" };

export async function fetchStanding(id: string): Promise<Standing> {
  const c = cloud();
  if (!c) return { kind: "unknown" };
  const result = await readPublicEvent(asDb(c), { id });
  if (!result.ok) return { kind: result.reason === "deleted" ? "deleted" : "unknown" };
  const event = result.value.event;
  if (event.cancelled) return { kind: "cancelled", cancelled: event.cancelled };
  // A lives tournament that is over, however it ended (#197). Team events have no finish yet (#90).
  const team = "kind" in event && event.kind === "team";
  if (!team && (event as PublicTournament).status === "done") return { kind: "finished" };
  return { kind: "open" };
}

const SERVER_TIMEOUT_MS = 8000;

/**
 * Null value means this event does not take sign-ups.
 *
 * Asked of the server (GET /api/v1/events/:id/signup, no key). A read changes
 * nothing, so when the server says its route is off here or gives no clear
 * answer, signup_info is asked directly as before.
 */
export async function fetchSignupInfo(id: string): Promise<Result<SignupInfo | null>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await signupSummaryFromServer(id, { timeoutMs: SERVER_TIMEOUT_MS });
    if (result.status === "summary") return { ok: true, value: result.summary };
    if (result.status === "use-legacy") pauseServer();
  }
  return viaApi((db) => signupInfo(db, { id }));
}

/** The sign-up this device's private code belongs to. Null when the code matches none. */
export const fetchMySignup = (id: string, code: string) => viaApi<MySignup | null>((db) => mySignup(db, { id, code }));

/** Cancels the sign-up this private code belongs to. Null value means the code matches none any more. */
export const cancelMySignup = (id: string, code: string) =>
  viaApi<MySignup | null>(async (db) => {
    const result = await cancelSignup(db, { id, code });
    return !result.ok && result.reason === "not-found" ? { ok: true, value: null } : result;
  });

/**
 * Where the event stands on its public copy, for a player's "My sign-ups"
 * page: "missing" when the database says there is no such event (the host
 * deleted it). Read through @runout/api's readPublicEvent, the same public
 * read of the tournaments table the live view makes; it moves to the server
 * with the public view's own slice. Team events carry no status, so they
 * read as running.
 */
export async function fetchEventStatus(id: string): Promise<Result<Exclude<PublicStatus, null>>> {
  const c = cloud();
  if (!c) return { ok: false, error: NOT_CONNECTED };
  const result = await readPublicEvent(asDb(c), { id });
  // Since #131 the API tells a deleted event ("deleted") apart from one that never existed ("not-found"): both are gone for this list.
  if (!result.ok) return result.reason === "not-found" || result.reason === "deleted" ? { ok: true, value: "missing" } : { ok: false, error: result.error };
  const status = "status" in result.value.event ? result.value.event.status : undefined;
  return { ok: true, value: status === "setup" || status === "done" ? status : "running" };
}

/**
 * Signs a player up through the server (POST /api/v1/events/:id/signups). Only
 * when the server answers that its route is not available here does it sign up
 * through the database directly (sign_up, which hands back the private code,
 * or register_player on a database without 0011); never on a timeout or an
 * unclear failure, because that sign-up may have gone through (signing up
 * again with the same phone then answers "listed"). Either answer carries the
 * private code for a new place on the list (missing only on a database without
 * 0011, or without 0018 for the server's route).
 */
export async function register(id: string, player: SignupInput): Promise<Result<SignupReply>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await signUpOnServer({ id, player }, { timeoutMs: SERVER_TIMEOUT_MS });
    if (result.status === "signed-up") return { ok: true, value: result.reply };
    if (result.status === "refused") return { ok: false, error: result.message };
    if (result.status === "error") return { ok: false, error: UNREACHABLE };
    pauseServer();
  }
  return viaApi<SignupReply>((db) => registerPlayer(db, { id, player }));
}

/**
 * The director's list with contact details. Asked of the server (GET
 * /api/v1/events/:id/signups, key in a header). A read changes nothing, so
 * when the server says its route is off here or gives no clear answer,
 * load_registrations is asked directly as before.
 */
export async function fetchRegistrations(id: string, key: string): Promise<Result<SignupAdmin>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await signupsFromServer({ id, key }, { timeoutMs: SERVER_TIMEOUT_MS });
    if (result.status === "list") return { ok: true, value: result.list };
    if (result.status === "refused") return { ok: false, ...refusal(result.code, result.message) };
    if (result.status === "use-legacy") pauseServer();
  }
  return call<SignupAdmin>("load_registrations", { p_id: id, p_key: key });
}

/**
 * Sends a director's change through the server, and to the old function only
 * when the server says its route is off here. Never on a timeout or an unclear
 * failure: the change may have gone through, and the tab reads the list again.
 */
async function directorChange<T>(id: string, viaServer: () => Promise<ServerSignupChange<T>>, viaOld: () => Promise<Result<T>>): Promise<Result<T>> {
  if (!cloud()) return { ok: false, error: NOT_CONNECTED };
  if (isId(id) && serverOn()) {
    const result = await viaServer();
    if (result.status === "changed") return { ok: true, value: result.value };
    if (result.status === "refused") return { ok: false, ...refusal(result.code, result.message) };
    if (result.status === "error") return { ok: false, error: UNREACHABLE };
    pauseServer();
  }
  return viaOld();
}

/** Opens or closes sign-ups and sets the cap (PUT /api/v1/events/:id/signup-settings, or set_signup). */
export const saveSignup = (id: string, key: string, open: boolean, cap: number | null) =>
  directorChange<SignupInfo>(
    id,
    () => signupSettingsOnServer({ id, key, open, cap }, { timeoutMs: SERVER_TIMEOUT_MS }),
    () => call<SignupInfo>("set_signup", { p_id: id, p_key: key, p_open: open, p_cap: cap }),
  );

/** Confirms, waitlists or removes one sign-up (PATCH /api/v1/events/:id/signups/:registrationId, or set_registration_status). */
export const setRegistrationStatus = (id: string, key: string, registrationId: string, status: RegistrationStatus) =>
  directorChange<null>(
    id,
    () => registrationStatusOnServer({ id, key, registrationId, status }, { timeoutMs: SERVER_TIMEOUT_MS }),
    () => call<null>("set_registration_status", { p_id: id, p_key: key, p_registration_id: registrationId, p_status: status }),
  );

/** A correction has no database function of its own: only the server's route takes it (0230). */
export const NO_CORRECTIONS_HERE = "This server can't take corrections yet. Nothing was changed.";

/**
 * Corrects one sign-up's name, phone and email (PUT
 * /api/v1/events/:id/signups/:registrationId/details). There is no old way:
 * when the server says its routes are off here, nothing is sent and the
 * director is told so. Never sent again on no answer.
 */
export const editSignupDetails = (id: string, key: string, registrationId: string, details: SignupDetails) =>
  directorChange<SignupDetailsReply>(
    id,
    () => signupDetailsOnServer({ id, key, registrationId, ...details }, { timeoutMs: SERVER_TIMEOUT_MS }),
    async () => ({ ok: false, error: NO_CORRECTIONS_HERE }),
  );

/** A claim code has no database function of its own: only the server's route makes one (0239). */
export const NO_CLAIMS_HERE = "This server can't make claim codes yet. Nothing was changed.";

/**
 * A one-time claim code for one typed-in walk-in (POST
 * /api/v1/events/:id/players/:entryId/claim-code, decision 0046). Only the
 * server makes one; never sent again on no answer.
 */
export const makeClaimCode = (id: string, key: string, entryId: string) =>
  directorChange<ClaimCodeReply>(
    id,
    () => claimCodeOnServer({ id, key, entryId }, { timeoutMs: SERVER_TIMEOUT_MS }),
    async () => ({ ok: false, error: NO_CLAIMS_HERE }),
  );

/** Removes any account link from one typed-in walk-in (DELETE /api/v1/events/:id/players/:entryId/account). */
export const removeClaim = (id: string, key: string, entryId: string) =>
  directorChange<ClaimUndoReply>(
    id,
    () => claimUndoOnServer({ id, key, entryId }, { timeoutMs: SERVER_TIMEOUT_MS }),
    async () => ({ ok: false, error: NO_CLAIMS_HERE }),
  );

/** Null value means this team event does not take sign-ups. */
export const fetchTeamSignupInfo = (id: string) => viaApi((db) => teamSignupInfo(db, { id }));

export const registerTeam = (id: string, team: TeamSignupInput) => viaApi<TeamSignupReply>((db) => registerTeamAction(db, { id, team }));

export const fetchTeamRequests = (id: string, key: string) => viaApi((db) => loadTeamRequests(db, { id, key }));

export const saveTeamSignup = (id: string, key: string, open: boolean) => viaApi((db) => setTeamSignup(db, { id, key, open }));

export const setTeamRequestStatus = (id: string, key: string, requestId: string, status: TeamRequestStatus) =>
  viaApi((db) => setTeamRequestStatusAction(db, { id, key, requestId, status }));

/**
 * Corrects a team request's team name, captain's contact and players' names
 * (PUT /api/v1/events/:id/team-requests/:requestId/details, 0230), where wrong
 * keys are counted and limited as for a sign-up's correction. As for a
 * sign-up's correction there is no old way: with the server's routes off
 * here, nothing is sent. Never sent again on no answer.
 */
export const editTeamRequest = (id: string, key: string, requestId: string, team: TeamSignupInput) =>
  directorChange<TeamRequestDetailsReply>(
    id,
    () => teamRequestDetailsOnServer({ id, key, requestId, team }, { timeoutMs: SERVER_TIMEOUT_MS }),
    async () => ({ ok: false, error: NO_CORRECTIONS_HERE }),
  );
