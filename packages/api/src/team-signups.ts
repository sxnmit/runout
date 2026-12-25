// Team sign-up. The rules are in packages/domain/src/team-signup.ts and in
// packages/db/supabase/migrations/0226_team_signups.sql, which checks
// everything again; these actions check first so a mistake comes back in plain words.

import { checkTeamSignup, cleanName, type TeamRequest, type TeamRequestField, type TeamRequestStatus, type TeamSignupInput } from "@runout/domain/team-signup";
import { trimPhone } from "@runout/domain/signup";
import { call, fail, ok, type Db, type Result } from "./db.ts";
import { checkRef, isId, isUuid, type EventRef } from "./check.ts";

/** What anyone with the event's link may see. Team names only. */
export type TeamSignupInfo = {
  open: boolean;
  name: string;
  date: string;
  /** The team cap minus the teams whose deposit is in. */
  spotsLeft: number;
  /** Teams that asked and are waiting for the host, oldest first. */
  requested: string[];
};

/** The director's view of team sign-ups for one event. */
export type TeamSignupAdmin = { open: boolean; requests: TeamRequest[] };

/**
 * The answer to a team's request. "listed" means this phone has already asked
 * for this event; it never says how that went, because whoever typed the phone
 * may not be its owner.
 */
export type TeamSignupReply = { status: "requested" | "waitlisted" | "listed" };

const STATUSES: TeamRequestStatus[] = ["new", "added", "declined"];

/** The public summary of team sign-ups. Null when the event does not take them. No key needed. */
export async function teamSignupInfo(db: Db, input: { id: string }): Promise<Result<TeamSignupInfo | null>> {
  if (!isId(input?.id)) return ok(null);
  return (await call(db, "team_signup_info", { p_event_id: input.id })) as Result<TeamSignupInfo | null>;
}

/** Asks for a spot for a team. Open to anyone with the link, so it never needs the key. */
export async function registerTeam(db: Db, input: { id: string; team: TeamSignupInput }): Promise<Result<TeamSignupReply>> {
  if (!isId(input?.id)) return fail("not-found", "There is no event with that id.");
  const t = input.team;
  const shaped =
    t &&
    typeof t.teamName === "string" &&
    typeof t.captainName === "string" &&
    typeof t.captainPhone === "string" &&
    typeof t.email === "string" &&
    Array.isArray(t.players) &&
    t.players.every((p) => p && typeof p.name === "string" && typeof p.sl === "number");
  if (!shaped) return fail("invalid", "A team sign-up needs a team name, captain's name, phone, email (blank when not given) and each player's name and skill level.");
  // The team size and skill level cap are the event's: the database checks those.
  const problems = checkTeamSignup(t, null);
  if (problems.length) return fail("invalid", `${problems.join(". ")}.`);
  return (await call(db, "register_team", {
    p_event_id: input.id,
    // Cleaned as the form checked them (Unicode NFC, spaces collapsed); the database cleans the spaces again.
    p_team_name: cleanName(t.teamName),
    p_captain_name: cleanName(t.captainName),
    p_captain_phone: trimPhone(t.captainPhone),
    p_email: t.email.trim() || null,
    p_players: t.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
  })) as Result<TeamSignupReply>;
}

/** Opens or closes team sign-ups. The number of spots is the event's team cap. */
export async function setTeamSignup(db: Db, input: EventRef & { open: boolean }): Promise<Result<TeamSignupInfo>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (typeof input.open !== "boolean") return fail("invalid", "Say whether sign-ups are open.");
  return (await call(db, "set_team_signup", { p_id: input.id, p_key: input.key, p_open: input.open })) as Result<TeamSignupInfo>;
}

/** Every team request for the event, with the captain's phone and email. Needs the key. */
export async function loadTeamRequests(db: Db, input: EventRef): Promise<Result<TeamSignupAdmin>> {
  const bad = checkRef(input);
  if (bad) return bad;
  return (await call(db, "load_team_requests", { p_id: input.id, p_key: input.key })) as Result<TeamSignupAdmin>;
}

/**
 * Marks a new request added (once its team is on the director's list) or
 * declined, or restores a declined one to new. Any other change is refused in
 * plain words; asking for the status a request already has changes nothing.
 */
export async function setTeamRequestStatus(db: Db, input: EventRef & { requestId: string; status: TeamRequestStatus }): Promise<Result<null>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (!STATUSES.includes(input.status)) return fail("invalid", "A team request is new, added or declined.");
  if (!isUuid(input.requestId)) return fail("not-found", "There is no such team request for this event.");
  const result = await call(db, "set_team_request_status", {
    p_id: input.id,
    p_key: input.key,
    p_request_id: input.requestId,
    p_status: input.status,
  });
  if (!result.ok && result.error === "No such request.") return fail("not-found", "There is no such team request for this event.");
  return result.ok ? ok(null) : result;
}

/** What a correction answers: the names of the fields that changed, empty when none did. */
export type TeamRequestEdit = { fields: TeamRequestField[] };

/**
 * Corrects a team request's team name, captain's name, phone and email, and
 * its players' names (0230's edit_team_request, which checks everything again
 * as register_team does and writes the audit entry with the changed fields'
 * names only). Skill levels come along as they are. Needs the key. Refused
 * for a team already added to the event: its details are changed on the Teams tab.
 */
export async function editTeamRequest(db: Db, input: EventRef & { requestId: string; team: TeamSignupInput }): Promise<Result<TeamRequestEdit>> {
  const bad = checkRef(input);
  if (bad) return bad;
  if (!isUuid(input.requestId)) return fail("not-found", "There is no such team request for this event.");
  const t = input.team;
  const shaped =
    t &&
    typeof t.teamName === "string" &&
    typeof t.captainName === "string" &&
    typeof t.captainPhone === "string" &&
    typeof t.email === "string" &&
    Array.isArray(t.players) &&
    t.players.every((p) => p && typeof p.name === "string" && typeof p.sl === "number");
  if (!shaped) return fail("invalid", "A team request needs a team name, captain's name, phone, email (blank when not given) and each player's name and skill level.");
  const problems = checkTeamSignup(t, null);
  if (problems.length) return fail("invalid", `${problems.join(". ")}.`);
  const result = await call(db, "edit_team_request", {
    p_id: input.id,
    p_key: input.key,
    p_request_id: input.requestId,
    p_team_name: cleanName(t.teamName),
    p_captain_name: cleanName(t.captainName),
    p_captain_phone: trimPhone(t.captainPhone),
    p_email: t.email.trim() || null,
    p_players: t.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
  });
  if (!result.ok && result.error === "No such request.") return fail("not-found", "There is no such team request for this event.");
  return result as Result<TeamRequestEdit>;
}
