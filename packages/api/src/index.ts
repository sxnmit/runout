// Typed actions over Runout's database functions and the rules in
// @runout/domain. Each takes a Db (see db.ts), checks its input, and answers
// with a Result: the value, or a reason and a plain-language error.

export type { Db, DbFunction, DbReply, Reason, Result } from "./db.ts";
export { isId, type EventRef } from "./check.ts";
export {
  addPlayer,
  addRegistrations,
  cancelEvent,
  createEvent,
  deleteEvent,
  endEarly,
  loadEvent,
  readPublicEvent,
  reopenEvent,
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
  cancelSignup,
  loadRegistrations,
  mySignup,
  registerPlayer,
  setRegistrationStatus,
  setSignup,
  signupInfo,
  type MySignup,
  type SignupAdmin,
  type SignupInfo,
  type SignupReply,
} from "./signups.ts";
export {
  editTeamRequest,
  loadTeamRequests,
  registerTeam,
  setTeamRequestStatus,
  setTeamSignup,
  teamSignupInfo,
  type TeamSignupAdmin,
  type TeamSignupInfo,
  type TeamRequestEdit,
  type TeamSignupReply,
} from "./team-signups.ts";
