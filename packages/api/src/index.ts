// Typed actions over Runout's database functions and the rules in
// @runout/domain. Each takes a Db (see db.ts), checks its input, and answers
// with a Result: the value, or a reason and a plain-language error.

export type { Db, DbFunction, DbReply, Reason, Result } from "./db.ts";
export type { EventRef } from "./check.ts";
export {
  addPlayer,
  addRegistrations,
  createEvent,
  loadEvent,
  readPublicEvent,
  reportResult,
  saveEvent,
  startEvent,
  type AtRev,
  type DirectorEvent,
  type NewEvent,
  type PublicEvent,
  type SaveOutcome,
} from "./events.ts";
export {
  loadRegistrations,
  registerPlayer,
  setRegistrationStatus,
  setSignup,
  signupInfo,
  type SignupAdmin,
  type SignupInfo,
  type SignupReply,
} from "./signups.ts";
export {
  loadTeamRequests,
  registerTeam,
  setTeamRequestStatus,
  setTeamSignup,
  teamSignupInfo,
  type TeamSignupAdmin,
  type TeamSignupInfo,
  type TeamSignupReply,
} from "./team-signups.ts";
