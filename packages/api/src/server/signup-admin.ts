// The director's side of sign-ups (logic migration slice 4): the list with
// contact details, opening and closing sign-ups with the cap, and confirm,
// waitlist or remove, each followed by promotion from the waiting list. The
// key is checked before anything is locked or read (require_director); every
// change runs in one transaction with the event's sign-up settings row locked,
// the same lock the public sign-up takes, so a removal racing incoming
// sign-ups never gives a spot twice. No HTTP here (handle.ts) and no rule here
// (packages/domain/src/signup.ts: settingsRefusal, toPromote).

import { sameKey, type DirectorKey } from "@runout/domain/access";
import {
  trimPhone,
  checkSignupDetails,
  cleanSignupDetails,
  NO_SUCH_SIGNUP,
  problemsMessage,
  settingsRefusal,
  toPromote,
  type RegistrationStatus,
  type SignupDetailField,
  type SignupDetails,
} from "@runout/domain/signup";
import { checkTeamSignup, cleanName, TEAM_REQUEST_FIELDS, type TeamRequestField, type TeamSignupInput } from "@runout/domain/team-signup";
import type { Store } from "@runout/db/server";
import { CLAIM_CODE_MINUTES, CLAIM_NOT_SAVED, CLAIM_SIGNED_UP } from "@runout/domain/claims";
import type { ClaimCodeReply, ClaimUndoReply, SignupAdminReply, SignupDetailsReply, SignupSettingsBody, SignupSettingsReply, TeamRequestDetailsReply } from "../contract.ts";
import { sentence } from "../db.ts";
import { OverLimit, type Limit, type RateLimited } from "./limits.ts";
import { hashKey, WRONG_KEY } from "./save-event.ts";
import { raisedByDatabase } from "./save-event.ts";
import { CANCELLED_SIGNUP, summaryOf } from "./signup.ts";
import { claimCodeHash, newClaimCode } from "./claim-codes.ts";

type WrongKey = { ok: false; code: "wrong-key"; message: string };
const wrongKey: WrongKey = { ok: false, code: "wrong-key", message: WRONG_KEY };

/** The key check the store runs before anything else is read: an unknown event and a wrong key get the same answer, as require_director gives. */
const keyCheck = (input: { key: DirectorKey; keyHash?: string }) => {
  // keyHash: a device key's stands for the event's own key (device-keys.ts).
  const presented = input.keyHash ?? hashKey(input.key);
  return (keyHash: string | null) => keyHash !== null && sameKey(keyHash, presented);
};

export type SignupListOutcome = { ok: true; reply: SignupAdminReply } | WrongKey;

/** The director's list of sign-ups, with phones and emails (load_registrations). */
export async function loadSignups(store: Store, input: { id: string; key: DirectorKey; keyHash?: string }): Promise<SignupListOutcome> {
  const list = await store.loadSignups(input.id, keyCheck(input));
  if (list === null || list === "refused") return wrongKey;
  return { ok: true, reply: list };
}

/**
 * `promoted` is the sign-ups let off the waiting list by this change (the ids
 * given to `write.finish`), for the push after it (PH8). Never in the reply.
 */
export type SettingsOutcome = { ok: true; reply: SignupSettingsReply; promoted: string[] } | WrongKey | { ok: false; code: "refused"; message: string };

/**
 * Opens or closes sign-ups and sets the cap (set_signup), then lets people
 * off the waiting list if the cap went up. Answers the public summary after
 * the change, as set_signup did.
 */
export async function setSignupSettings(store: Store, input: { id: string; key: DirectorKey; keyHash?: string; settings: SignupSettingsBody }): Promise<SettingsOutcome> {
  const { open, cap } = input.settings;
  const outcome = await store.withSignupAdmin<SettingsOutcome>(input.id, keyCheck(input), async (event, write) => {
    const refusal = settingsRefusal(event.kind);
    if (refusal) return { ok: false, code: "refused", message: refusal };
    const { confirmed, waiting } = await write.putSettings(open, cap);
    // Lets people off the waiting list while spots are free (promote_waitlist), and commits.
    const promoted = toPromote(cap, confirmed, waiting);
    const summary = await write.finish(promoted, { summary: true });
    if (!summary) throw new Error("the sign-up settings row is missing after it was written");
    return { ok: true, reply: summaryOf(summary), promoted };
  });
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

/** `promoted`: as for SettingsOutcome. */
export type StatusOutcome = { ok: true; promoted: string[] } | WrongKey | { ok: false; code: "not-found" | "refused"; message: string };

/**
 * Confirms, waitlists or removes one sign-up (set_registration_status), then
 * lets people off the waiting list while spots are free. A director may
 * confirm past the cap: the cap holds sign-ups back, not the director.
 * `registrationId` is null when the id was malformed: the key is still
 * checked first, so a wrong key is refused whatever id it names.
 */
export async function setRegistrationStatus(
  store: Store,
  input: { id: string; key: DirectorKey; keyHash?: string; registrationId: string | null; status: RegistrationStatus },
): Promise<StatusOutcome> {
  const { registrationId } = input;
  let outcome: StatusOutcome | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<StatusOutcome>(input.id, keyCheck(input), async (_event, write) => {
      // A malformed id (null) names no sign-up: answered after the key check, before any lock.
      if (registrationId === null) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      const { settings, changed, line } = await write.setStatus(registrationId, input.status);
      if (!changed) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      // Lets people off the waiting list while spots are free (promote_waitlist), and commits.
      // An event that never took sign-ups has no cap to fill: promote_waitlist did nothing then.
      const promoted = settings ? toPromote(settings.cap, line.confirmed, line.waiting) : [];
      await write.finish(promoted);
      return { ok: true, promoted };
    });
  } catch (e) {
    // Putting a withdrawn sign-up back on the list of a cancelled event: 0010's
    // trigger refuses it and the transaction is rolled back. Withdrawing and
    // the other changes still work while cancelled.
    if (raisedByDatabase(e, "this event was cancelled")) return { ok: false, code: "refused", message: CANCELLED_SIGNUP };
    throw e;
  }
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

/** What a correction is refused with when the new phone is another sign-up's for this event (0230). */
export const PHONE_TAKEN = "Another sign-up for this event already has that phone number.";
const PHONE_TAKEN_RAISED = "another sign-up for this event already has that phone";

/**
 * The limit a correction with the right key is counted against
 * (limits.ts, correctionLimits): the event's corrections this minute.
 * `judge` turns the counts into a refusal, or null.
 */
export type CorrectionLimits = { limits: Limit[]; judge(counts: number[]): RateLimited | null };

/** A correction over its limit, in the outcome's shape. */
type Limited = { ok: false; code: "rate-limited"; message: string; retryAfter: number };

/**
 * Counts one correction once the key is right, before the details are
 * checked or anything is locked, so a correction over the limit waits on
 * nobody; OverLimit rolls its count back with the transaction.
 */
async function countCorrection(write: { count(counters: Limit[]): Promise<number[]> }, limits: CorrectionLimits | undefined): Promise<void> {
  if (!limits) return;
  const refused = limits.judge(await write.count(limits.limits));
  if (refused) throw new OverLimit(refused);
}

export type DetailsOutcome =
  | { ok: true; reply: SignupDetailsReply }
  | WrongKey
  | Limited
  | { ok: false; code: "not-found" | "refused"; message: string }
  | { ok: false; code: "invalid"; message: string; problems: string[] };

/**
 * Corrects one sign-up's name, phone and email (0230's server_signup_edit,
 * which also writes the audit entry with the changed fields' names). The key
 * is checked first, then the details, with the sign-up form's own rule
 * (checkSignupDetails), so only the director learns what is wrong with them.
 * Nothing is locked for a wrong key or a bad detail. Not refused once the
 * event is over or cancelled: the director's other sign-up changes still
 * work then, and a correction is the player's right while the details are
 * kept. `registrationId` null: as for setRegistrationStatus.
 */
export async function editSignupDetails(
  store: Store,
  input: { id: string; key: DirectorKey; keyHash?: string; registrationId: string | null; details: SignupDetails; limits?: CorrectionLimits },
): Promise<DetailsOutcome> {
  const { registrationId } = input;
  let outcome: DetailsOutcome | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<DetailsOutcome>(input.id, keyCheck(input), async (_event, write) => {
      await countCorrection(write, input.limits);
      if (registrationId === null) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      const problems = checkSignupDetails(input.details);
      if (problems.length > 0) return { ok: false, code: "invalid", message: problemsMessage(problems), problems };
      const { name, phone, email } = cleanSignupDetails(input.details);
      const edited = await write.editDetails(registrationId, { name, phone, email });
      if (!edited.found) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      return { ok: true, reply: { fields: edited.fields as SignupDetailField[] } };
    });
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    if (raisedByDatabase(e, PHONE_TAKEN_RAISED)) return { ok: false, code: "refused", message: PHONE_TAKEN };
    throw e;
  }
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

/** What a team request correction answers when this event has no request with that id. */
export const NO_SUCH_TEAM_REQUEST = "There is no such team request for this event.";

export type TeamDetailsOutcome =
  | { ok: true; reply: TeamRequestDetailsReply }
  | WrongKey
  | Limited
  | { ok: false; code: "not-found" | "refused"; message: string }
  | { ok: false; code: "invalid"; message: string; problems: string[] };

const TEAM_FIELDS = new Set<string>(TEAM_REQUEST_FIELDS);

/**
 * Corrects one team request's team name, captain's contact and players'
 * names (0230's server_team_request_edit, which checks everything again as
 * register_team does, takes the team sign-up locks and writes the audit
 * entry). As for a sign-up's correction: the key is checked first (a wrong
 * one counts toward the director routes' limit in the route), then the form's
 * own checks (checkTeamSignup); the database's refusals (team size, SL cap,
 * a taken name, player or phone, a team already added) come back in its
 * plain words. `requestId` null: a malformed id, answered as no such request.
 */
export async function editTeamRequestDetails(
  store: Store,
  input: { id: string; key: DirectorKey; keyHash?: string; requestId: string | null; team: TeamSignupInput; limits?: CorrectionLimits },
): Promise<TeamDetailsOutcome> {
  const { requestId, team } = input;
  let outcome: TeamDetailsOutcome | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<TeamDetailsOutcome>(input.id, keyCheck(input), async (_event, write) => {
      await countCorrection(write, input.limits);
      if (requestId === null) return { ok: false, code: "not-found", message: NO_SUCH_TEAM_REQUEST };
      const problems = checkTeamSignup(team, null);
      if (problems.length > 0) return { ok: false, code: "invalid", message: `${problems.join(". ")}.`, problems };
      const edited = await write.editTeamRequest(requestId, {
        teamName: cleanName(team.teamName),
        captainName: cleanName(team.captainName),
        captainPhone: trimPhone(team.captainPhone),
        email: team.email.trim() || null,
        players: team.players.map((p) => ({ name: cleanName(p.name), sl: p.sl })),
      });
      if (!edited.found) return { ok: false, code: "not-found", message: NO_SUCH_TEAM_REQUEST };
      return { ok: true, reply: { fields: edited.fields.filter((f): f is TeamRequestField => TEAM_FIELDS.has(f)) } };
    });
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    // The function's own refusals are raise exception (P0001) in plain words for the director.
    const err = e as { code?: unknown; message?: unknown } | null;
    if (err?.code === "P0001" && typeof err.message === "string") return { ok: false, code: "refused", message: sentence(err.message) };
    throw e;
  }
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

export type ClaimOutcome<T> =
  | { ok: true; reply: T }
  | WrongKey
  | Limited
  | { ok: false; code: "not-found" | "refused"; message: string };

/**
 * Makes a one-time claim code for one typed-in walk-in of this event
 * (decision 0046, 0239's server_claim_code_issue). The key is checked first,
 * then the event's claim code count (a wrong key never counts there), then
 * the entry. Only the code's hash goes to the database; the code comes back
 * once, here, for the director's screen. `entryId` null: a malformed id,
 * answered as not saved yet, after the key. `code` lets tests pick the code.
 */
export async function issueClaimCode(
  store: Store,
  input: { id: string; key: DirectorKey; keyHash?: string; entryId: string | null; limits?: CorrectionLimits; code?: () => string },
): Promise<ClaimOutcome<ClaimCodeReply>> {
  const { entryId } = input;
  let outcome: ClaimOutcome<ClaimCodeReply> | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<ClaimOutcome<ClaimCodeReply>>(input.id, keyCheck(input), async (_event, write) => {
      await countCorrection(write, input.limits);
      if (entryId === null) return { ok: false, code: "not-found", message: CLAIM_NOT_SAVED };
      const code = (input.code ?? newClaimCode)();
      const issued = await write.issueClaimCode(entryId, claimCodeHash(code), CLAIM_CODE_MINUTES * 60);
      if (issued.status !== "issued") {
        return issued.status === "signed-up" ? { ok: false, code: "refused", message: CLAIM_SIGNED_UP } : { ok: false, code: "not-found", message: CLAIM_NOT_SAVED };
      }
      return { ok: true, reply: { code, name: issued.name, expiresAt: issued.expiresAt } };
    });
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    throw e;
  }
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

/**
 * Removes any account link, and any live code, from one typed-in walk-in of
 * this event (0239's server_claim_undo): the director's undo of a wrong
 * claim. The same answer whether or not an account was linked.
 */
export async function undoClaim(
  store: Store,
  input: { id: string; key: DirectorKey; keyHash?: string; entryId: string | null; limits?: CorrectionLimits },
): Promise<ClaimOutcome<ClaimUndoReply>> {
  const { entryId } = input;
  let outcome: ClaimOutcome<ClaimUndoReply> | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<ClaimOutcome<ClaimUndoReply>>(input.id, keyCheck(input), async (_event, write) => {
      await countCorrection(write, input.limits);
      if (entryId === null) return { ok: false, code: "not-found", message: CLAIM_NOT_SAVED };
      const undone = await write.undoClaim(entryId);
      if (undone === "signed-up") return { ok: false, code: "refused", message: CLAIM_SIGNED_UP };
      if (undone === "not-found") return { ok: false, code: "not-found", message: CLAIM_NOT_SAVED };
      return { ok: true, reply: { removed: true } };
    });
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    throw e;
  }
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}
