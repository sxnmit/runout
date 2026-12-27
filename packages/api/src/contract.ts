// The HTTP contract of the /api/v1 routes: request schemas, reply shapes and
// error codes, defined once so the server and every client agree. Safe for
// browsers: no server code, no database, no secrets.

import { z } from "zod";
import { MAX_CAP, REGISTRATION_STATUSES, type Registration, type RegistrationStatus } from "@runout/domain/signup";
import { VENUE_ROLES, type VenueRole, type VenueSettings } from "@runout/domain/venue-access";

/** Every failure answers `{ error: ApiError }` with the HTTP status of its code. */
export const ERROR_STATUS = {
  /** The input failed its schema. `fields` lists each path. */
  invalid: 400,
  /** No usable director key. */
  "no-key": 401,
  /**
   * Venue routes (slice 5): no sign-in token, or one that does not pass (bad
   * signature, expired, another project's, not a signed-in user). One answer
   * for all of them, so a caller learns nothing about which check failed.
   */
  "not-signed-in": 401,
  /**
   * Venue routes: signed in, but not allowed. Not on the venue's staff (or no
   * such venue: the same answer), or a role the action is not for.
   */
  forbidden: 403,
  /** The key is not this event's. Also the answer for an event row nobody may save, and for a load of an event that does not exist. */
  "wrong-key": 403,
  /**
   * No such route: a client may use the old path for this attempt. Also (slice
   * 4) no such sign-up for this event, with `fields` naming `registrationId`,
   * so a client can tell the two apart.
   */
  "not-found": 404,
  /** Someone saved first. `rev` is the stored revision. */
  stale: 409,
  /** Memberships: a rule refused the change as things stand (already a member, a plan closed to joins, cancel first). The message says which; `fields[0].path` is the rule's key. */
  conflict: 409,
  /** The `Idempotency-Key` of the last accepted save, sent again with a different body. Nothing was saved. `rev` is the stored revision. */
  "save-id-reused": 422,
  /** A rule said no (slice 3B: sign-ups not open, closed, started, or the event's sign-up limit). The message says which, in the words players have always read. */
  refused: 422,
  /** The event was deleted (0010_event_lifecycle.sql): nothing was saved, and it can't come back under this id. */
  deleted: 410,
  /** Body over the limit. */
  "too-large": 413,
  /** The body is not sent as application/json. */
  "unsupported-media-type": 415,
  /** Too many requests (slice 3A limits). The `Retry-After` header gives the seconds to wait; nothing was done. */
  "rate-limited": 429,
  /** This route is switched off here (no database set up); the client may use the old path. Gone at the slice's close-out. */
  "use-legacy": 503,
  /** The database could not be reached. Try again later; nothing was saved. */
  unavailable: 503,
  /** A bug. The detail is in the server's error report under the request id. */
  internal: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export type ApiError = {
  code: ErrorCode;
  /** Written for a director, never a raw database error. */
  message: string;
  requestId: string;
  fields: { path: string; message: string }[];
  /** With `stale` and `save-id-reused`: the stored revision. */
  rev?: number;
};

export type ApiReply<T> = { data: T } | { error: ApiError };

/** An event id, as save_tournament has always taken them. */
export const EventId = z.string().regex(/^[a-z0-9]{6,16}$/);

/** The largest revision Postgres's integer column can hold after one more save. */
const MAX_REV = 2_147_483_646;

/**
 * PUT /api/v1/events/:id. The director's full copy and the revision it is
 * based on (0 for an event never saved). The server builds the public copy;
 * clients no longer send one. The copy itself is checked by checkSnapshot in
 * @runout/domain/save.
 */
export const SaveEventBody = z.strictObject({
  event: z.record(z.string(), z.unknown()),
  baseRev: z.int().min(0).max(MAX_REV),
});
export type SaveEventBody = z.infer<typeof SaveEventBody>;

/** 200 to PUT /api/v1/events/:id: the revision the copy is stored as. */
export type SaveEventReply = { rev: number };

/** Why GET /api/v1/events/:id found no director copy to give (see directorCopy in @runout/domain/load). */
export type Unusable = "no-director-copy" | "wrong-kind" | "unreadable";

/**
 * 200 to GET /api/v1/events/:id (director key required). `event` is the
 * director's full copy, brought up to date by the server, and `rev` the
 * revision it was stored as, read together. `event` is null when the row
 * holds nothing a director can work from; `unusable` says why, and `rev` is
 * still the stored revision.
 */
export type LoadEventReply = { event: Record<string, unknown>; rev: number } | { event: null; rev: number; unusable: Unusable };

/** 200 to GET /api/v1/events/:id/rev (no key): the stored revision, or null for an event never saved. Nothing else. The address takes no query string (400 invalid). */
export type EventRevReply = { rev: number | null };

/**
 * Cache-Control for a successful GET /api/v1/events/:id/rev: shared caches
 * (Vercel's edge) may answer it for 2 seconds, browsers must ask again. Only
 * this answer is ever cached; every other reply is no-store.
 */
export const REV_CACHE_CONTROL = "public, max-age=0, s-maxage=2";

/**
 * POST /api/v1/events/:id/signups. What a player typed, every field present
 * ("" or null when not given), nothing else. The rating and skill level are
 * checked as whole numbers in range by checkSignup in @runout/domain/signup,
 * with the words the form shows.
 */
export const SignupBody = z.strictObject({
  name: z.string(),
  phone: z.string(),
  email: z.string(),
  fargoRating: z.number().nullable(),
  skill: z.number().nullable(),
  fargoId: z.string(),
});
export type SignupBody = z.infer<typeof SignupBody>;

/**
 * 200 to POST /api/v1/events/:id/signups. "listed" means the phone was already
 * on the list for this event; it never says whether that person has a spot,
 * because whoever typed the phone may not be its owner, and it carries no code.
 * A new place on the list carries the sign-up's private code (32 hex
 * characters), which sees and cancels this one sign-up, as sign_up's answer
 * does (0011 and 0018_server_signup_codes.sql). It is missing only on a
 * database without 0018. The code is the player's secret: the reply is never
 * cached and never logged. "listed" carries privateLinks: true when this
 * database gives sign-ups private codes, so the page can say a sign-up made
 * on another phone came with a link; without it, only the host can change a
 * spot. It is the same for every phone, so it tells nothing about this one.
 */
export type SignupReply = { status: "confirmed" | "waitlisted"; code?: string } | { status: "listed"; privateLinks?: true };

/**
 * 200 to GET /api/v1/events/:id/signup (no key): what signup_info has always
 * answered, or null when the event takes no sign-ups. Names only: never a
 * phone, an email, a Fargo ID or whether anyone paid. `name`, `date` and
 * `entryFee` are read from the public copy as they are (null when missing).
 * `startTime` is the tournament's start time ("19:30", @runout/domain/start-time),
 * present only when the director set one that can be shown.
 */
export type SignupSummary = {
  open: boolean;
  cap: number | null;
  name: string;
  date: string;
  startTime?: string;
  entryFee: number;
  started: boolean;
  confirmed: string[];
  waitlisted: number;
};

/**
 * The hall an event is played at, as its public pages show it: the listed hall
 * page's id (the page is /venues/<id>), name and street address. Never the venue
 * account behind it, who put the event there or when.
 */
export type EventHall = {
  id: string;
  name: string;
  addressLine: string;
  city: string;
  region: string;
};

/**
 * 200 to GET /api/v1/events/:id/hall (no key): where the event is played, or
 * hall null when it isn't at a hall, its hall has no hall page, the page is
 * hidden, or there is no such event. Every case without a hall answers the
 * same, so it tells nothing about a hidden page or whether the event exists.
 * The address takes no query string (400 invalid).
 */
export type EventHallReply = { hall: EventHall | null };

/**
 * Cache-Control for a successful GET /api/v1/events/:id/hall: shared caches may
 * answer it for a minute (an event rarely moves hall), browsers ask again.
 */
export const EVENT_HALL_CACHE_CONTROL = "public, max-age=0, s-maxage=60";

/**
 * PUT /api/v1/events/:id/signup-settings (director key). Opens or closes
 * sign-ups and sets the spots, as set_signup took them: `cap` a whole number
 * from 1 to 200, or null for no limit. Raising the cap lets people off the
 * waiting list, oldest first; lowering it moves nobody back.
 */
export const SignupSettingsBody = z.strictObject({
  open: z.boolean(),
  cap: z.int().min(1).max(MAX_CAP).nullable(),
});
export type SignupSettingsBody = z.infer<typeof SignupSettingsBody>;

/** 200 to PUT /api/v1/events/:id/signup-settings: the public summary after the change, as set_signup answered (signup_info). */
export type SignupSettingsReply = SignupSummary;

/**
 * 200 to GET /api/v1/events/:id/signups (director key): what
 * load_registrations answers. `open` is false and `cap` null when the event
 * has never taken sign-ups. Every sign-up, every status, in line order, with
 * the phone, email and Fargo ID as typed. Never cached.
 */
export type SignupAdminReply = { open: boolean; cap: number | null; registrations: Registration[] };

/**
 * PATCH /api/v1/events/:id/signups/:registrationId (director key): confirm,
 * waitlist or remove one sign-up. Any change lets people off the waiting
 * list while spots are free, as set_registration_status did. 200 answers
 * `null`, as the function answered nothing; the list is read again for what
 * changed.
 */
export const RegistrationStatusBody = z.strictObject({
  status: z.enum(REGISTRATION_STATUSES as [RegistrationStatus, ...RegistrationStatus[]]),
});
export type RegistrationStatusBody = z.infer<typeof RegistrationStatusBody>;

/**
 * PUT /api/v1/events/:id/signups/:registrationId/details (director key):
 * correct one sign-up's name, phone and email (the privacy notice's "ask the
 * event's director"). Checked as a sign-up is (checkSignup); a blank email
 * clears it. 200 answers `{ fields }`, the names of the fields that changed
 * (empty when nothing did); the list is read again for the new values. Each
 * change is written to the audit log with those names only, never a value.
 */
export const SignupDetailsBody = z.strictObject({
  name: z.string().max(200),
  phone: z.string().max(100),
  email: z.string().max(200),
});
export type SignupDetailsBody = z.infer<typeof SignupDetailsBody>;
/**
 * The fields that changed, nothing else. A correction never moves a sign-up
 * to another person or merges two, and the answer never says whether the new
 * phone is on anyone else's record (that would make the route a phone
 * lookup): it is the same for any phone. The tabs show one fixed line on
 * every phone change instead (CORRECTION_WORDS.phoneChanged).
 */
export type SignupDetailsReply = { fields: ("name" | "phone" | "email")[] };

/**
 * PUT /api/v1/events/:id/team-requests/:requestId/details (director key):
 * correct one team request's team name, captain's name, phone and email, and
 * its players' names (skill levels come along as they are). Checked as a new
 * request is (checkTeamSignup, then the database as register_team checks);
 * a blank email clears it. 200 answers `{ fields }`, the names of the fields
 * that changed. Wrong keys count toward the director routes' limit. Each
 * change is in the audit log with those names only.
 */
export const TeamRequestDetailsBody = z.strictObject({
  teamName: z.string().max(200),
  captainName: z.string().max(200),
  captainPhone: z.string().max(100),
  email: z.string().max(200),
  players: z.array(z.strictObject({ name: z.string().max(200), sl: z.number() })).max(20),
});
export type TeamRequestDetailsBody = z.infer<typeof TeamRequestDetailsBody>;
export type TeamRequestDetailsReply = { fields: ("teamName" | "captainName" | "phone" | "email" | "players")[] };

/**
 * A player's id in an event's list (the engine's uid: letters and digits), as
 * the claim code routes name it (decision 0046).
 */
export const EntryId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/**
 * POST /api/v1/events/:id/players/:entryId/claim-code (director key): a
 * one-time code that hands one typed-in walk-in's player record to whoever
 * types it on their signed-in account, within 15 minutes. Shown to the player
 * in person; Runout never sends it. No body. 200 answers the code, the name on
 * the list and when it stops working. A new code for the same player stops
 * the old one. 409 refused for a player added from a sign-up (they link from
 * their own phone); 404 naming entryId when the player isn't saved yet.
 */
export type ClaimCodeReply = { code: string; name: string; expiresAt: string };
/**
 * DELETE /api/v1/events/:id/players/:entryId/account (director key): removes
 * any account link, and any live code, from one typed-in walk-in. The same
 * answer whether or not an account was linked.
 */
export type ClaimUndoReply = { removed: true };

/** A registration id: a UUID, as Postgres writes it. */
export const RegistrationId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** The client's id for one queued save, sent as `Idempotency-Key`. A UUID fits. */
export const SaveId = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);

// ---------------------------------------------------------------------------
// Venue access (slice 5). Every route needs the caller's Supabase sign-in
// token as `Authorization: Bearer <token>`; the venue app's own server
// mounts them. Every answer is no-store.
// ---------------------------------------------------------------------------

/** A UUID, as Postgres writes them: a venue, a user (a staff member) or an invite. */
/**
 * League routes that take both the operator key and a sign-in (setting a
 * league's hall): the key stays in Authorization, the sign-in token goes in
 * this header as `Bearer <token>`.
 */
export const LEAGUE_SIGN_IN_HEADER = "x-runout-sign-in";

export const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

const VenueRoleSchema = z.enum(VENUE_ROLES as unknown as [VenueRole, ...VenueRole[]]);

/** POST /api/v1/venues: a new venue, with the caller as its owner (create_venue). The rest of its settings take their defaults. */
export const CreateVenueBody = z.strictObject({
  name: z.string().max(400),
  timezone: z.string().max(100),
});
export type CreateVenueBody = z.infer<typeof CreateVenueBody>;

/**
 * PATCH /api/v1/venues/:venueId: any of the venue's settings, at least one
 * (owner or manager). Fields left out keep their stored values; the result
 * is checked whole (checkVenueSettings in @runout/domain/venue-access).
 */
export const VenueSettingsBody = z
  .strictObject({
    name: z.string().max(400),
    timezone: z.string().max(100),
    currency: z.string().max(10),
    taxRateBp: z.int(),
    dayCutoffHour: z.int(),
    peakDays: z.array(z.int()).max(7),
    peakStartHour: z.int().nullable(),
    peakEndHour: z.int().nullable(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "at least one setting" });
export type VenueSettingsBody = z.infer<typeof VenueSettingsBody>;

/** A venue as the venue routes answer it. */
export type VenueReply = VenueSettings & { id: string };

/** 200 to POST /api/v1/venues: the new venue and the caller's role there. */
export type CreateVenueReply = { venue: VenueReply; role: "owner" };

/**
 * POST /api/v1/venues/:venueId/invites (owner): an invite for this role,
 * for one email address when `email` is given (only a sign-in with that
 * address can accept it; checkInviteEmail), or a link anyone signed in can
 * use when it is left out. Nothing is emailed: the owner shares the link.
 */
export const InviteBody = z.strictObject({ role: VenueRoleSchema, email: z.string().max(400).optional() });
export type InviteBody = z.infer<typeof InviteBody>;

/**
 * 200 to POST /api/v1/venues/:venueId/invites. `token` is the only copy
 * there will ever be: the database keeps its SHA-256 alone. It works once,
 * until `expiresAt` (7 days, ISO 8601). `email` is the address it is for, as stored.
 */
export type InviteReply = { inviteId: string; token: string; role: VenueRole; expiresAt: string; email?: string | null };

/** 200 to GET /api/v1/venues: the caller's venues and their role at each, by name. */
export type MyVenuesReply = { venues: { venueId: string; name: string; role: VenueRole }[] };

/** A member of a venue's staff as GET /api/v1/venues/:venueId/staff lists them. `email` is filled for an owner only. */
export type StaffMemberReply = { userId: string; role: VenueRole; displayName: string | null; email: string | null; joinedAt: string; you: boolean };

/** An invite not yet used, for the owner's list. `expired` is judged on the server's clock. */
export type PendingInviteReply = { inviteId: string; role: VenueRole; email: string | null; createdAt: string; expiresAt: string; expired: boolean };

/**
 * 200 to GET /api/v1/venues/:venueId/staff (any member): the caller's own
 * role, the staff (owners first), and the open invites (owners only; empty
 * for anyone else).
 */
export type StaffListReply = { venueId: string; role: VenueRole; staff: StaffMemberReply[]; invites: PendingInviteReply[] };

/** POST /api/v1/invites/peek: what an invite link is for, before accepting. The token is in the body, never the address. */
export const PeekInviteBody = z.strictObject({ token: z.string().max(200) });
export type PeekInviteBody = z.infer<typeof PeekInviteBody>;

/**
 * 200 to POST /api/v1/invites/peek: the venue's name and role when the link
 * is real, and whether the caller could accept it now ("open") or why not,
 * in accept's words (`message`). A link that names no invite answers
 * `state: "not-valid"` with no venue, the same for every bad link.
 */
export type PeekInviteReply =
  | { state: "not-valid"; message: string }
  | { state: "open" | "used" | "expired" | "wrong-email" | "already-staff"; venueName: string; role: VenueRole; message: string | null };

/** POST /api/v1/invites/accept: the token from the invite link, in the body, never in the address. */
export const AcceptInviteBody = z.strictObject({ token: z.string().max(200) });
export type AcceptInviteBody = z.infer<typeof AcceptInviteBody>;

/** 200 to POST /api/v1/invites/accept: the venue joined and the role. */
export type AcceptInviteReply = { venueId: string; role: VenueRole };

/** PATCH /api/v1/venues/:venueId/staff/:userId (owner): the member's new role. */
export const StaffRoleBody = z.strictObject({ role: VenueRoleSchema });
export type StaffRoleBody = z.infer<typeof StaffRoleBody>;

/** 200 to PATCH /api/v1/venues/:venueId/staff/:userId: the member and their role now. */
export type StaffRoleReply = { userId: string; role: VenueRole };

export const SAVE_ID_HEADER = "idempotency-key";
export const REQUEST_ID_HEADER = "x-request-id";

// Drills and practice (issue #293).
export * from "./practice-contract.ts";
