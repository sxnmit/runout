// @runout/api/server: the /api/v1 routes, for server code only. It reaches the
// database through a Store, so never import it from a browser or phone
// (ESLint refuses the import in client code).

export { handle, type Deps, type ErrorReport, type RequestLog } from "./handle.ts";
export { saveEvent, hashKey, type SaveInput, type SaveLimits, type SaveOutcome } from "./save-event.ts";
export { limitsFromEnv, LIMITS_SECRET_VARIABLE, type LimitsConfig } from "./limits.ts";
export { signUp, signupSummary, type SignupInput, type SignupLimits, type SignupOutcome } from "./signup.ts";
export { handleVenue, type VenueDeps, type VenueErrorReport, type VenueRequestLog } from "./venue-handle.ts";
export { staffAuthFromEnv, SUPABASE_URL_VARIABLE, JWT_SECRET_VARIABLE, type StaffAuthConfig } from "./staff-token.ts";
export { handleAccount, isAccountPath, type AccountDeps, type AccountErrorReport, type AccountRequestLog } from "./account-handle.ts";
export { handleVenueFinder, isVenueFinderPath, PUBLIC_READS_PER_MINUTE, type VenueFinderDeps, type VenueFinderErrorReport, type VenueFinderRequestLog } from "./venue-finder-handle.ts";
