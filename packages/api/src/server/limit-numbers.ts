// Every number behind the /api/v1 request limits, in one place, so changing
// one is a one-line pull request. The rules that use them are in limits.ts and
// rev-memo.ts; the reasons are in docs/decisions/0006-logic-in-repo.md
// ("Slice 3A notes"). Windows are fixed and aligned to UTC: a minute starts at
// :00 seconds, an hour at :00 minutes, a day at midnight UTC.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** New events (first saves of a new id) one caller may make in an hour. */
export const CREATES_PER_HOUR = 10;
/** New events one caller may make in a day. */
export const CREATES_PER_DAY = 30;

/** Saves of one event a minute, from anyone with its key. Counted before the save writes, so one over the limit writes nothing. */
export const SAVES_PER_MINUTE = 120;

/** Wrong director keys one caller may send for one event in a minute; past that, its wrong keys are answered 429. */
export const WRONG_KEYS_PER_MINUTE = 10;
/**
 * How long that caller's wrong keys for that event are then answered 429,
 * uncounted. The right key still works during the block (handle.ts, blockOn).
 */
export const WRONG_KEY_BLOCK_MS = 5 * MINUTE_MS;

/** Sign-ups one caller may send for one event in SIGNUP_WINDOW_MS (slice 3B). Counted before the rule, so a refused or "listed" sign-up counts too; one refused for the limit does not. */
export const SIGNUPS_PER_EVENT = 5;
/** The window of SIGNUPS_PER_EVENT: 10 minutes, aligned to UTC (:00, :10, :20 ...). */
export const SIGNUP_WINDOW_MS = 10 * MINUTE_MS;
/** Sign-ups one caller may send across all events in an hour. */
export const SIGNUPS_PER_HOUR = 30;

/**
 * Venue routes (slice 5): actions one signed-in user may send in a minute,
 * across every venue. Every request with a valid sign-in counts, refused
 * ones included, before anything else is checked.
 */
export const STAFF_ACTIONS_PER_MINUTE = 120;

/**
 * Floor requests per signed-in user a minute (POS1): their own counter, apart
 * from the staff count above, because a counter phone reads the floor every
 * 5 seconds while staff start, end and move table time between reads. 300 is
 * 5 a second, well past a busy night and well short of a flood.
 */
export const FLOOR_ACTIONS_PER_MINUTE = 300;

/**
 * Venue routes: requests without a valid sign-in (no token, or one that fails
 * the check) one caller address may send in a minute; past that they are
 * answered 429 instead of 401. A whole venue's wifi is one address, so this is
 * well above what expired tokens on one network send. A valid sign-in from the
 * same address is never held back by it.
 */
export const UNSIGNED_STAFF_PER_MINUTE = 30;

/** Counter rows are deleted this long after their window ends. */
export const SWEEP_AFTER_MS = HOUR_MS;
/** Ended rows deleted by one request at most. */
export const SWEEP_BATCH = 100;

/** How long one server instance reuses an event's revision for GET /events/:id/rev, counted from when its read started. */
export const REV_MEMO_MS = 1_000;
/** Events whose revision one instance remembers at most; the oldest is dropped first. */
export const REV_MEMO_EVENTS = 5_000;

/** The shortest RUNOUT_LIMITS_SECRET the server accepts. */
export const MIN_SECRET_LENGTH = 32;
