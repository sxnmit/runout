// The HTTP contract of the /api/v1 routes: request schemas, reply shapes and
// error codes, defined once so the server and every client agree. Safe for
// browsers: no server code, no database, no secrets.

import { z } from "zod";
import { MAX_CAP, REGISTRATION_STATUSES, type Registration, type RegistrationStatus } from "@runout/domain/signup";

/** Every failure answers `{ error: ApiError }` with the HTTP status of its code. */
export const ERROR_STATUS = {
  /** The input failed its schema. `fields` lists each path. */
  invalid: 400,
  /** No usable director key. */
  "no-key": 401,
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
  /** The `Idempotency-Key` of the last accepted save, sent again with a different body. Nothing was saved. `rev` is the stored revision. */
  "save-id-reused": 422,
  /** A rule said no (slice 3B: sign-ups not open, closed, started, or the event's sign-up limit). The message says which, in the words players have always read. */
  refused: 422,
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
 */
export type SignupSummary = {
  open: boolean;
  cap: number | null;
  name: string;
  date: string;
  entryFee: number;
  started: boolean;
  confirmed: string[];
  waitlisted: number;
};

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

/** A registration id: a UUID, as Postgres writes it. */
export const RegistrationId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** The client's id for one queued save, sent as `Idempotency-Key`. A UUID fits. */
export const SaveId = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);

export const SAVE_ID_HEADER = "idempotency-key";
export const REQUEST_ID_HEADER = "x-request-id";
