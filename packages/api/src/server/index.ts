// @runout/api/server: the /api/v1 routes, for server code only. It reaches the
// database through a Store, so never import it from a browser or phone
// (ESLint refuses the import in client code).

export { handle, type Deps, type ErrorReport, type RequestLog } from "./handle.ts";
export { saveEvent, hashKey, type SaveInput, type SaveLimits, type SaveOutcome } from "./save-event.ts";
export { limitsFromEnv, LIMITS_SECRET_VARIABLE, type LimitsConfig } from "./limits.ts";
export { signUp, signupSummary, type SignupInput, type SignupLimits, type SignupOutcome } from "./signup.ts";
export { handleVenue, isVenuePath, type VenueDeps, type VenueErrorReport, type VenueRequestLog } from "./venue-handle.ts";
export { handleVenueFloor, isVenueFloorPath, type VenueFloorDeps, type VenueFloorErrorReport, type VenueFloorRequestLog } from "./venue-floor-handle.ts";
export { handleVenueMenu, isVenueMenuPath, type VenueMenuDeps, type VenueMenuErrorReport, type VenueMenuRequestLog } from "./venue-menu-handle.ts";
export { handleVenuePos, isVenuePosPath, type VenuePosDeps, type VenuePosErrorReport, type VenuePosRequestLog } from "./venue-pos-handle.ts";
export { staffAuthFromEnv, SUPABASE_URL_VARIABLE, JWT_SECRET_VARIABLE, type StaffAuthConfig } from "./staff-token.ts";
export {
  endMembershipsOf,
  handleMemberships,
  isMembershipsPath,
  type MembershipsDeps,
  type MembershipsErrorReport,
  type MembershipsNote,
  type MembershipsRequestLog,
} from "./memberships.ts";
export {
  APP_URL_VARIABLE,
  billingFromEnv,
  BillingFailed,
  isTestKey,
  STRIPE_KEY_VARIABLE,
  STRIPE_WEBHOOK_SECRET_VARIABLE,
  verifyStripeSignature,
  type Billing,
  type CheckoutInput,
} from "./billing.ts";
export { handlePractice, isPracticePath, type PracticeDeps, type PracticeErrorReport, type PracticeRequestLog } from "./practice-handle.ts";
export { handleLeague, isLeaguePath, LEAGUE_ROUTES, type LeagueDeps, type LeagueRoute } from "./league/handle.ts";
export { handleAccount, isAccountPath, type AccountDeps, type AccountErrorReport, type AccountRequestLog } from "./account-handle.ts";
export { handleVenueFinder, isVenueFinderPath, PUBLIC_READS_PER_MINUTE, type VenueFinderDeps, type VenueFinderErrorReport, type VenueFinderRequestLog } from "./venue-finder-handle.ts";
export { handleRankings, type RankingsDeps, type RankingsErrorReport, type RankingsRequestLog } from "./rankings-handle.ts";
export { handleUpcoming, isUpcomingPath, type UpcomingDeps, type UpcomingErrorReport, type UpcomingRequestLog } from "./upcoming-handle.ts";
export {
  expoSender,
  EXPO_SEND_URL,
  EXPO_TOKEN_VARIABLE,
  pushOn,
  PUSH_SWITCH_VARIABLE,
  senderFromEnv,
  type PushMessage,
  type PushSender,
  type SendResult,
} from "./push-send.ts";
export { createNotifier, eventOver, promotedMessage, tableCalls, tableMessage, type Notifier, type TableCall } from "./push-triggers.ts";
export { handlePushToken, isPushTokenPath, type PushTokenDeps } from "./push-token.ts";
