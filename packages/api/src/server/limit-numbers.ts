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

/**
 * Sign-up and team request corrections of one event a minute, from anyone
 * with its key (both routes share the count). Counted before the correction
 * locks or writes anything, so one over the limit changes nothing.
 */
export const CORRECTIONS_PER_MINUTE = 30;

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
 * Venue routes: requests without a valid sign-in (no token, or one that fails
 * the check) one caller address may send in a minute; past that they are
 * answered 429 instead of 401. A whole venue's wifi is one address, so this is
 * well above what expired tokens on one network send. A valid sign-in from the
 * same address is never held back by it.
 */
export const UNSIGNED_STAFF_PER_MINUTE = 30;

/**
 * Sign-in email changes (decision 0042): requests one account may send in an hour and in a
 * day, counted before anything else is checked, refused ones included. Supabase Auth's own
 * email limits apply on top.
 */
export const EMAIL_CHANGES_PER_HOUR = 5;
export const EMAIL_CHANGES_PER_DAY = 10;
/**
 * Claims with a director's code (decision 0046): tries one account may make in an hour and in
 * a day, counted before the code is read, wrong ones included. A code is 40 random bits and
 * works for 15 minutes, so 20 tries a day finds one with odds of about 1 in 50 billion.
 */
export const CLAIMS_PER_HOUR = 10;
export const CLAIMS_PER_DAY = 20;
/**
 * A hall's member list download (CSV, owner or manager only): copies one account may take in an
 * hour and in a day, across every hall, counted before the role is checked, refused ones
 * included. A hall checking its counter list a few times a night never gets near it; a script
 * pulling lists over and over stops quickly.
 */
export const MEMBER_EXPORTS_PER_HOUR = 10;
export const MEMBER_EXPORTS_PER_DAY = 30;
/** Claim codes made or links removed on one event in a minute, with the right key. A director never gets near it. */
export const CLAIM_CODES_PER_MINUTE = 20;
/**
 * Seconds between two of one account's email change requests (0233's begin). Must stay at or
 * above Supabase Auth's per-user email interval (Auth, Rate limits; 60 s by default), or a
 * second request could be refused by Supabase for a free address but not for a taken one.
 */
export const EMAIL_CHANGE_SPACING_S = 120;
/**
 * The least time a request takes to answer, sent or not, so a taken address (which Supabase
 * answers at once) doesn't answer much faster than a free one (which waits for the email).
 */
export const EMAIL_CHANGE_FLOOR_MS = 1_500;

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
