// The database side of the server routes: plain SQL statements, no rules.
// Written once over a small Sql interface, so the same statements run on the
// pooled Postgres connection in production (server.ts) and on PGlite in tests
// (local.ts). The rules that decide what to write are in packages/domain.

import { practiceStoreOver, type PracticeStore } from "./practice.ts";
import { accountStore, type AccountStore } from "./accounts-store.ts";
import { accessStore, type AccessStore } from "./access-store.ts";
import { setActor, venueStaffStore, type VenueStaffStore } from "./venue-staff-store.ts";
import { venueFinderStore, type VenueFinderStore } from "./venue-finder-store.ts";

export type Row = Record<string, unknown>;

/** One statement and its parameters. Parameters only, never string building. */
export type Statement = { text: string; params?: unknown[] };

/** What a statement answered: its rows, and how many rows it wrote or read. */
export type Result<T extends Row = Row> = { rows: T[]; count: number };

/**
 * Statements inside a transaction the store opened. Parameters only, never
 * string building. A jsonb parameter is passed as the value itself, not as
 * JSON text: each driver serializes it once. Every parameter is cast in the
 * SQL ($1::text, $2::jsonb), so the server never has to guess its type.
 */
export interface Sql {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<Result<T>>;
  /**
   * Optional: sends `statements` together and gets every answer back in one
   * round trip, in order. None of them can use another's result. With
   * `commit`, the transaction's commit goes in the same round trip, right
   * after them, and the transaction is over: nothing more may be sent. So a
   * lock taken earlier in the transaction is let go as soon as these have
   * run, without waiting for the answer to travel back first (issue #222).
   * If one of them fails, the transaction fails as with `query`, and nothing
   * is committed. A driver without it (PGlite in tests, a test's recording
   * connection) gets the statements one by one, and the transaction commits
   * when the store's function returns; the outcome is the same.
   */
  batch?(statements: Statement[], options?: { commit?: boolean }): Promise<Result[]>;
}

/** Where the store gets a transaction from: a Postgres pool or a PGlite database. */
export interface Connection {
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}

/** An event's row as the server reads it. A missing value is null, never undefined. */
export type LockedEvent = { keyHash: string | null; rev: number; lastSaveId: string | null; lastSaveHash: string | null };

/** What a save writes. `state` is the public copy, `priv` the director's, `saveHash` the SHA-256 of the request body. */
export type EventWrite = { state: unknown; priv: unknown; saveId: string | null; saveHash: string };

/** The writes allowed while one event is locked. */
export interface LockedEventWriter {
  /** Makes the event at revision 1, with its key. */
  create(write: EventWrite & { keyHash: string }): Promise<void>;
  /** Stores both copies as revision `rev`, which must be the locked revision plus one. */
  update(write: EventWrite & { rev: number }): Promise<void>;
  /**
   * Adds one to each counter in api_limits, in this transaction, and returns
   * each count after, in the counters' order. A counter's row stays locked
   * until the transaction ends, so two requests on one counter are counted
   * one after the other and never lose an update.
   */
  count(counters: Counter[]): Promise<number[]>;
}

/** One request counter in api_limits: `bucket` counted in the fixed window from `windowStart` to `windowEnd`. */
export type Counter = { bucket: string; windowStart: Date; windowEnd: Date };

/** What a limited request asks of api_limits before its own work, in one statement. */
export type LimitCheck = {
  /** Counters to add one to. Each bucket at most once. */
  counters: Counter[];
  /** Buckets whose rows are blocks: the answer says until when the latest one still runs. */
  blocks: string[];
  now: Date;
  /** Rows whose window ended before this are deleted, at most `sweepBatch` of them. */
  sweepBefore: Date;
  sweepBatch: number;
};

/** The counts after `counters` were added to, in their order, and the end of the latest running block, if any. */
export type LimitState = { counts: number[]; blockedUntil: Date | null };

/** An event as a director loads it: both copies and the revision they belong to, read in one statement. */
export type LoadedEvent = { priv: unknown; pub: unknown; rev: number };

/**
 * What anyone may see of an event's sign-ups, read as signup_info reads it:
 * the sign-up settings, a few fields of the public copy (null when missing),
 * the confirmed names in the order they signed up, and how many wait. No
 * phone, email, Fargo ID or payment is read.
 */
export type SignupSummaryRow = {
  open: boolean;
  cap: number | null;
  name: string | null;
  date: string | null;
  /** A lives tournament's start time as stored in its public copy ("19:30"), null when none. Optional, so test doubles need not set it. */
  startTime?: string | null;
  entryFee: unknown;
  status: string | null;
  confirmed: string[];
  waitlisted: number;
};

/**
 * Where an event is played, as its public pages show it (0247's
 * server_event_hall_public): the listed hall page of the venue account the
 * event is at, never the account itself. Null: not at a hall, the account has
 * no hall page, the page is hidden, or the database has no 0247 yet.
 */
export type EventHallRow = {
  id: string;
  name: string;
  addressLine: string;
  city: string;
  region: string;
};

/**
 * One event's sign-ups as a sign-up sees them, read once its settings row is
 * locked. `settings` is null when the event takes no sign-ups (or does not
 * exist); the rest is then empty. `existing` is this phone's sign-up for the
 * event, any status.
 */
export type SignupRow = {
  settings: { open: boolean; cap: number | null } | null;
  status: string | null;
  rows: number;
  confirmed: number;
  existing: { id: string; status: "confirmed" | "waitlisted" | "withdrawn" } | null;
};

/** What a sign-up writes, already cleaned and checked by the server. */
export type SignupPerson = {
  name: string;
  phone: string;
  phoneKey: string;
  email: string | null;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
};

/** The writes a sign-up may make while the event's sign-up settings are locked. */
export interface SignupWriter {
  /**
   * A new sign-up with `status`: finds the player by phone key or adds them
   * (a later sign-up never changes the player row: anyone can type any
   * phone), then adds the registration, stamped with the database's clock.
   * The transaction's last step: the writes, the sign-up's new private code
   * (0018_server_signup_codes.sql: the database makes the code, keeps only
   * its hash and refuses any sign-up not written in this transaction) and
   * the commit go in one round trip (issue #222). Answers the code, or null
   * on a database without 0018, which still takes the sign-up, with no code,
   * as sign_up's fallback to register_player does. The code is the player's
   * secret: never log it.
   */
  add(person: SignupPerson, status: "confirmed" | "waitlisted"): Promise<string | null>;
  /**
   * A withdrawn sign-up coming back: the registration `id` takes everything
   * typed this time and `status`, and is stamped now, so it goes to the back
   * of the line. The last step, as `add`, with its new private code: answers
   * the code, or null on a database without 0018.
   */
  rejoin(id: string, person: SignupPerson, status: "confirmed" | "waitlisted"): Promise<string | null>;
  /**
   * Whether this database gives sign-ups private codes (0018 has run), so a
   * phone already on the list can be told its sign-up came with a private
   * link. Asks without failing on a database without 0018.
   */
  codesReady(): Promise<boolean>;
}

/**
 * One sign-up as the director's list shows it (load_registrations): the
 * phone, email and Fargo ID as typed, and when it joined the line, in
 * milliseconds since 1970.
 */
export type RegistrationRow = {
  id: string;
  playerId: string;
  name: string;
  phone: string;
  email: string | null;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: "confirmed" | "waitlisted" | "withdrawn";
  at: number;
  /** When the player cancelled it themselves with their private code (0011_signup_codes.sql); null otherwise, a director's Remove included. */
  cancelledAt: number | null;
};

/** The director's list: the settings (closed and no cap when the event never took sign-ups) and every sign-up in line order. */
export type SignupList = { open: boolean; cap: number | null; registrations: RegistrationRow[] };

/** What a director's change needs to know about the event before it locks anything: the `kind` in its public copy (absent for a lives tournament). */
export type SignupAdminEvent = { kind: unknown };

/** The confirmed count and the waiting list, each waiting sign-up with when it joined the line in microseconds. */
export type SignupLine = { confirmed: number; waiting: { id: string; at: number }[] };

/** What making a claim code answers (0239). expiresAt is an ISO time. */
export type ClaimCodeIssue = { status: "issued"; name: string; expiresAt: string } | { status: "signed-up" | "not-found" };

/**
 * What a director's sign-up change may do inside its transaction. The
 * settings row lock is the one register_player and the sign-up route take,
 * so a change, a promotion and every sign-up for the event take turns. A
 * change is two round trips under the lock's reach: one that locks, changes
 * and reads the line, and `finish`, which promotes and commits. So the lock
 * is held for one round trip, not one per statement (issue #222).
 */
export interface SignupAdminWriter {
  /**
   * Locks the event's sign-up settings row, sets one sign-up's status and
   * reads the line after, in one round trip. `settings` is null when the
   * event has never taken sign-ups; `changed` is false when the event has no
   * sign-up with that id (a typed-in player is not a sign-up).
   */
  setStatus(
    registrationId: string,
    status: "confirmed" | "waitlisted" | "withdrawn",
  ): Promise<{ settings: { open: boolean; cap: number | null } | null; changed: boolean; line: SignupLine }>;
  /**
   * Locks the event's sign-up settings row and the event as setStatus does,
   * corrects one sign-up's name, phone and email (0230's server_signup_edit,
   * which writes the audit entry) and commits, in one round trip. The details
   * come checked and cleaned. `found` is false when the event has no sign-up
   * with that id; `fields` names what changed (empty: nothing was written).
   * Only the sign-up's own fields change, never the person it belongs to,
   * and the answer never says whether the phone is on anyone else's record.
   * Throws the database's refusal when another sign-up for the event has the
   * new phone; the transaction is rolled back then.
   */
  editDetails(
    registrationId: string,
    details: { name: string; phone: string; email: string | null },
  ): Promise<{ found: boolean; fields: string[] }>;
  /**
   * Corrects one team request's team name, captain's contact and players
   * (0230's server_team_request_edit, which takes the team sign-up locks,
   * checks everything again as register_team does and writes the audit
   * entry) and commits. `found` false: the event has no request with that
   * id. Throws the database's refusal (a plain-words message) otherwise;
   * the transaction is rolled back then.
   */
  editTeamRequest(
    requestId: string,
    team: { teamName: string; captainName: string; captainPhone: string; email: string | null; players: { name: string; sl: number }[] },
  ): Promise<{ found: boolean; fields: string[] }>;
  /**
   * Makes a one-time claim code for one typed-in player of this event, named
   * by its id in the event's list (0239's server_claim_code_issue, which
   * replaces the player's older code and writes the audit entry). `hash` is
   * the code's sha256; the code itself never reaches the database. signed-up:
   * the entry came from a sign-up (it links from its own phone); not-found: no
   * such entry in the event's saved rows.
   */
  issueClaimCode(entryId: string, hash: string, seconds: number): Promise<ClaimCodeIssue>;
  /** Removes any account link, and any live code, from one typed-in player of this event (0239's server_claim_undo). */
  undoClaim(entryId: string): Promise<"done" | "signed-up" | "not-found">;
  /**
   * Adds one to each counter in api_limits, in this transaction, and returns
   * each count after, in the counters' order (as LockedEventWriter.count).
   * A correction counts before it locks anything, so one over its limit
   * waits on nobody, and its counts roll back with it when it is refused.
   */
  count(counters: Counter[]): Promise<number[]>;
  /** Makes the settings row if there is none, locks it, sets both values and reads the line after, in one round trip. */
  putSettings(open: boolean, cap: number | null): Promise<SignupLine>;
  /**
   * The change's last step: confirms these waitlisted sign-ups, reads the
   * public summary after them when `summary` is asked for (signup_info's
   * read; null otherwise), and commits, all in one round trip, so the event's
   * lock is let go as soon as they have run. Nothing may be sent after it.
   * Throws if a promoted sign-up was no longer waitlisted, which cannot
   * happen under the lock (the check is read after the commit).
   */
  finish(promote: string[], options?: { summary?: boolean }): Promise<SignupSummaryRow | null>;
}

/**
 * A venue's row as the server reads it (slice 5), in the API's names. Peak
 * days come sorted as stored.
 */
export type VenueRow = {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  taxRateBp: number;
  dayCutoffHour: number;
  peakDays: number[];
  peakStartHour: number | null;
  peakEndHour: number | null;
};

/** The settings a venue's change writes: every column venues_change covers. */
export type VenueSettingsWrite = Omit<VenueRow, "id">;

/** A venue locked for a change, and the caller's role there read after the lock (null: not on its staff). */
export type LockedVenue = { venue: VenueRow; role: string | null };

/** The writes allowed while one venue's row is locked. Every member and invite is this venue's: another venue's id changes nothing. */
export interface VenueWriter {
  /** A member's role at this venue, read under the lock, or null when they are not on its staff. */
  memberRole(userId: string): Promise<string | null>;
  /** How many owners the venue has, read under the lock. */
  owners(): Promise<number>;
  /** Whether the venue has any rate, and any session or tab still open (the currency checks). */
  currencyUse(): Promise<{ rates: boolean; open: boolean }>;
  /** Writes every settings column and answers the row as stored. */
  putSettings(settings: VenueSettingsWrite): Promise<VenueRow>;
  /** Sets a member's role. False when they are not on this venue's staff. */
  setRole(userId: string, role: string): Promise<boolean>;
  /** Removes a member. False when they are not on this venue's staff. */
  remove(userId: string): Promise<boolean>;
  /** Adds an invite with only its token's hash. Answers its id. */
  addInvite(invite: { role: string; tokenHash: string; createdBy: string; expiresAt: Date }): Promise<string>;
  /**
   * Adds an invite for one email address (lower case), replacing an open
   * invite to the same address. Answers its id, or null (nothing written)
   * when someone on the staff already signs in with that address (0102).
   */
  addEmailInvite(invite: { role: string; email: string; tokenHash: string; createdBy: string; expiresAt: Date }): Promise<string | null>;
  /** Deletes one of this venue's invites. False when the venue has no invite with that id. */
  cancelInvite(inviteId: string): Promise<boolean>;
}

/** An invite found by its token's hash, read with its venue and the invite locked, and whether the caller is on that venue's staff already. */
export type LockedInvite = {
  id: string;
  venueId: string;
  role: string;
  acceptedAt: Date | null;
  expiresAt: Date;
  alreadyStaff: boolean;
  /** Whether the caller may take it by address: true for a link-only invite, or when it was sent to the caller's sign-in email (0102). */
  emailMatches: boolean;
};

/** What accepting may write while the invite and its venue are locked. */
export interface InviteWriter {
  /**
   * Adds the caller to the venue's staff with the invite's role, and marks the
   * invite used by them at `at`. False, with nothing written, when they are on
   * the staff already (an old-path accept_invite may add them at the same moment).
   */
  accept(at: Date): Promise<boolean>;
}

export interface Store {
  /** Accounts (migration 0100, accounts-store.ts). Optional so stand-in stores for other routes need not carry it. */
  accounts?: AccountStore;
  /** Venue staff reads (migration 0102, venue-staff-store.ts). Optional, like accounts. */
  venueStaff?: VenueStaffStore;
  /** Venue finder (migration 0190, venue-finder-store.ts). Optional like accounts. */
  venues?: VenueFinderStore;
  /** Device access: owners, recovered devices and device keys (migration 0232, access-store.ts). Optional like accounts. */
  access?: AccessStore;
  /**
   * A director's load. Reads the key hash first (null when the event row has
   * no key row) and asks `mayRead`; only when it says yes are both copies and
   * their revision read, in one statement, so a load never pairs a newer
   * revision with an older copy. Null when there is no such event,
   * "refused" when `mayRead` said no. Takes no lock: a load never waits on a
   * save and never holds one up.
   */
  loadEvent(id: string, mayRead: (keyHash: string | null) => boolean): Promise<LoadedEvent | "refused" | null>;
  /** The event's revision, or null when there is no such event. Nothing else is read. */
  readRev(id: string): Promise<number | null>;
  /**
   * Runs `fn` in one transaction with the event's row locked (null when the
   * event does not exist yet). Saves of one event are judged one after the
   * other. If two first saves of a new id collide, the loser's transaction is
   * run once more, now seeing the winner's row.
   *
   * `beforeLock` is asked first, with the row read without a lock. When it
   * answers, that answer is returned and no lock is taken: a caller that can
   * be refused from what anyone may read (a wrong key) never waits on, or
   * holds up, the director's lock.
   */
  withEventLocked<T>(
    id: string,
    fn: (row: LockedEvent | null, write: LockedEventWriter) => Promise<T>,
    beforeLock?: (row: LockedEvent | null) => T | undefined,
  ): Promise<T>;
  /**
   * One transaction on api_limits, with the same time limits as a save:
   * deletes up to `sweepBatch` rows whose window ended before `sweepBefore`
   * (rows another request is deleting are skipped, never waited on), adds one
   * to each counter, and reads the end of the latest block among `blocks`
   * that runs past `now`.
   */
  limit(check: LimitCheck): Promise<LimitState>;
  /** The public summary of one event's sign-ups (signup_info's read), or null when it takes no sign-ups. Takes no lock. */
  readSignupSummary(id: string): Promise<SignupSummaryRow | null>;
  /**
   * readSignupSummary for several events in one transaction and one round trip (the same read
   * for each, so each answer matches /signup's), in the order given. Optional, so test doubles
   * need not have it; a caller without it reads them one by one.
   */
  readSignupSummaries?(ids: string[]): Promise<(SignupSummaryRow | null)[]>;
  /**
   * Where the event is played, for its public pages (0247), or null. Optional, so test doubles
   * need not have it; a caller without it answers null. Takes no lock.
   */
  readEventHall?(id: string): Promise<EventHallRow | null>;
  /**
   * A sign-up in one transaction. `beforeLock` runs first and is handed the
   * limit check of `limit` inside this transaction, so a sign-up refused by
   * a limit (thrown from `beforeLock`) rolls its own counts back and never
   * touches the event. Then the event's sign-up settings row is locked, as
   * register_player locks it, so sign-ups for one event (through either
   * path) and a director opening or closing them take turns; the event is
   * read again after the lock, so a sign-up that waited sees what the one
   * before it wrote; and `fn` decides and writes.
   */
  withSignupLocked<T>(
    id: string,
    phoneKey: string,
    fn: (row: SignupRow, write: SignupWriter) => Promise<T>,
    beforeLock?: (limit: (check: LimitCheck) => Promise<LimitState>) => Promise<void>,
  ): Promise<T>;
  /**
   * The director's list of sign-ups (load_registrations' read). Reads the key
   * hash first and asks `mayRead`; only then are the settings and the
   * sign-ups read, in one statement. Null when there is no such event,
   * "refused" when `mayRead` said no. Takes no lock.
   */
  loadSignups(id: string, mayRead: (keyHash: string | null) => boolean): Promise<SignupList | "refused" | null>;
  /**
   * A director's change to sign-ups, in one transaction. Reads the key hash
   * and the event's kind first, without a lock, and asks `mayChange`: a
   * wrong key never waits on, or holds up, the event's lock. Null when there
   * is no such event, "refused" when `mayChange` said no. Then `fn` locks
   * (through the writer), changes and promotes.
   */
  withSignupAdmin<T>(
    id: string,
    mayChange: (keyHash: string | null) => boolean,
    fn: (event: SignupAdminEvent, write: SignupAdminWriter) => Promise<T>,
  ): Promise<T | "refused" | null>;
  /**
   * Makes a venue with its settings' defaults and `userId` as its owner, in
   * one transaction (create_venue). Answers the row as stored.
   */
  createVenue(venue: { name: string; timezone: string; userId: string }): Promise<VenueRow>;
  /**
   * A change at one venue, in one transaction. The caller's role there is
   * read first, without a lock, and `beforeLock` asked: when it answers, that
   * answer is returned and nothing is locked, so someone who is not allowed
   * never waits on, or holds up, the venue's lock. Then the venue's row is
   * locked `for no key update` (which waits for keep_an_owner's `for update`
   * and makes it wait, but not a foreign key's check, so the old functions
   * never deadlock against it), the venue and the caller's role are read
   * again under it, and `fn` checks and writes. Null
   * when the venue does not exist (or was deleted while this waited).
   */
  withVenueLocked<T>(
    venueId: string,
    userId: string,
    beforeLock: (role: string | null) => T | undefined,
    fn: (locked: LockedVenue, write: VenueWriter) => Promise<T>,
  ): Promise<T | null>;
  /**
   * Accepting an invite, in one transaction. The invite is found by its
   * token's hash without a lock; then its venue's row is locked (so this
   * takes turns with every other change at the venue, in the same order),
   * then the invite row, and both are read again. `fn` gets null when no
   * invite has that hash (or it, or its venue, was deleted meanwhile).
   */
  withInviteLocked<T>(tokenHash: string, userId: string, fn: (invite: LockedInvite | null, write: InviteWriter) => Promise<T>): Promise<T>;
  /**
   * Drills and practice (issue #293, migration 0160), every statement scoped
   * to one player. Always set by storeOver; optional only so test doubles of
   * the other routes need not build one (the practice routes answer
   * use-legacy without it).
   */
  practice?: PracticeStore;
}

/** The database could not be reached or gave up waiting (timeouts, a full pool). Answered as 503 unavailable. */
export class StoreUnavailable extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`The database could not be reached (${code}).`);
    this.name = "StoreUnavailable";
    this.code = code;
  }
}

// Postgres error classes and codes that mean "not now", not "this is wrong":
// connection failures (08), too many connections (53300), shutting down (57P0x),
// a statement or lock timeout (57014, 55P03), a transaction Postgres rolled
// back because it waited on another in a circle (40P01, deadlock) or could
// not be put in order with it (40001, serialization), which goes through when
// asked again, a transaction left idle too long (25P03), a refused login (28P01 wrong password, 28000 no such role or
// not allowed), a database that does not exist (3D000), a server that offers
// no TLS when we require it (SSL_NOT_SUPPORTED) or whose certificate does not
// pass verify-full (Node's TLS codes below), all setup mistakes like a refused
// login, the driver's own network and time-limit codes (EAFNOSUPPORT: an
// address family this machine cannot reach, such as IPv6 on an IPv4-only
// host), and the server's own time limit (server.ts).
const UNAVAILABLE =
  /^(08|53|57P0|57014$|55P03$|40P01$|40001$|25P03$|28P01$|28000$|3D000$|SSL_NOT_SUPPORTED$|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAFNOSUPPORT$|CONNECT_TIMEOUT|CONNECTION_|QUERY_TIMEOUT$|QUEUE_TIMEOUT$|CANCEL_UNANSWERED$|TIME_LIMIT$|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_GET_ISSUER_CERT_LOCALLY$|UNABLE_TO_GET_ISSUER_CERT$|UNABLE_TO_VERIFY_LEAF_SIGNATURE$|ERR_TLS_CERT_ALTNAME_INVALID$|CERT_HAS_EXPIRED$|CERT_NOT_YET_VALID$|CERT_UNTRUSTED$)/;
// Supabase's pooler (Supavisor) refuses an unknown project or user with the
// generic internal error XX000 and this message. Only that message counts:
// any other XX000 is a bug, not an outage.
const POOLER_REFUSED = /tenant or user not found/i;
const UNIQUE_VIOLATION = "23505";

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

/** The error's code when it means the database cannot be reached or used right now, otherwise null. */
export function unavailableCode(e: unknown): string | null {
  const code = codeOf(e);
  if (UNAVAILABLE.test(code)) return code;
  const message = (e as { message?: unknown } | null)?.message;
  if (code === "XX000" && typeof message === "string" && POOLER_REFUSED.test(message)) return code;
  return null;
}

/**
 * Same limits as the public key's statements today: a stuck save becomes
 * "unavailable", never a hung request. The third ends a transaction left open
 * by a server instance that froze or vanished mid-save (it holds the event's
 * row lock until then); our own 6-second limit (server.ts) ends healthy ones
 * first. These are set per transaction (set_config's third argument, true, is
 * `set local`), not as connection settings, because through Supabase's
 * transaction pooler a connection setting reaches whichever backend the
 * pooler hands out, not ours. One statement, so one round trip, for all three.
 */
const LIMITS =
  "select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)";

/** Locks the event's row, so saves of one event are judged one after the other. */
const LOCK = "select 1 from public.tournaments where id = $1::text for update";

/**
 * Reads the event. Once before the lock, for what can be refused without it,
 * and again once the lock is held. The second is a separate statement on purpose: in
 * a single `select ... join ... for update` that waited on the lock, Postgres
 * re-reads only the locked row and keeps the joined key row from before the
 * wait, so a retry would see the new revision beside the old last_save_id
 * (the Postgres race test caught this; PGlite cannot wait on a lock). The left
 * join keeps an event row that has no key row (keyHash null), which
 * decideSave refuses rather than treating as new.
 */
const READ = `
  select k.key_hash, t.rev, k.last_save_id, k.last_save_hash
    from public.tournaments t
    left join public.tournament_keys k on k.id = t.id
   where t.id = $1::text`;

/** The key hash alone, for the check before anything else is read. */
const READ_KEY = "select k.key_hash from public.tournaments t left join public.tournament_keys k on k.id = t.id where t.id = $1::text";

/**
 * Both copies and their revision in one statement: one snapshot, so the
 * revision always belongs to the copies beside it (a save writes all three in
 * one transaction). The inner join drops an event with no key row, which the
 * key check has already refused.
 */
const READ_COPIES = `
  select k.private, t.state, t.rev
    from public.tournaments t
    join public.tournament_keys k on k.id = t.id
   where t.id = $1::text`;

const READ_REV = "select rev from public.tournaments where id = $1::text";

/**
 * Adds one to each counter given as `{"counters": [{bucket, window_start, window_end}]}`.
 * The counters come as one jsonb parameter, which both drivers send the same
 * way. The answer maps each bucket to its count after.
 */
const COUNT = `
  insert into public.api_limits as l (bucket, window_start, window_end, count)
  select c.bucket, c.window_start, c.window_end, 1
    from jsonb_to_recordset($1::jsonb -> 'counters') as c(bucket text, window_start timestamptz, window_end timestamptz)
  on conflict (bucket, window_start) do update set count = l.count + 1
  returning l.bucket, l.count`;

/**
 * A limit check in one statement, so one round trip: the clean-up of ended
 * windows (skip locked, so two requests never wait on each other's
 * clean-up), the counters, and the latest running block. The block is read
 * from the statement's snapshot, so a block this statement's counters would
 * start is not seen (the caller starts blocks itself, in a later statement).
 */
const LIMIT = `
  with swept as (
    delete from public.api_limits
     where (bucket, window_start) in (
       select bucket, window_start from public.api_limits
        where window_end < ($1::jsonb ->> 'sweepBefore')::timestamptz
        order by window_end
        limit ($1::jsonb ->> 'sweepBatch')::int
        for update skip locked)
  ), counted as (${COUNT})
  select coalesce((select jsonb_object_agg(bucket, count) from counted), '{}'::jsonb) as counts,
         (select max(window_end) from public.api_limits
           where bucket in (select jsonb_array_elements_text($1::jsonb -> 'blocks'))
             and window_end > ($1::jsonb ->> 'now')::timestamptz) as blocked_until`;

/**
 * What anyone may see of an event's sign-ups: the same columns and order as
 * signup_info (0002_signups.sql), and nothing else. Only sign-ups count
 * (source 'signup'), never players a director typed in.
 */
const READ_SIGNUP_SUMMARY = `
  select s.open, s.cap,
         t.state ->> 'name' as name,
         t.state ->> 'date' as date,
         t.state ->> 'startTime' as start_time,
         t.state -> 'entryFee' as entry_fee,
         t.state ->> 'status' as status,
         coalesce((select jsonb_agg(e.name order by e.created_at, e.id)
                     from public.registrations e
                    where e.event_id = t.id and e.source = 'signup' and e.status = 'confirmed'), '[]'::jsonb) as confirmed,
         (select count(*) from public.registrations e
           where e.event_id = t.id and e.source = 'signup' and e.status = 'waitlisted')::int as waitlisted
    from public.tournaments t
    join public.signup_settings s on s.event_id = t.id
   where t.id = $1::text`;

/** Locks the event's sign-up settings row, as register_player does, and reads it. No row: the event takes no sign-ups. */
const LOCK_SIGNUP_SETTINGS = "select open, cap from public.signup_settings where event_id = $1::text for update";

/**
 * Holds the event's row for share, right after the settings row and before
 * any registration row. 0010's trigger takes this lock when a withdrawn
 * sign-up comes back; a save holds the same row for update and then writes
 * the registration rows (0003). Taking it here first keeps one order for
 * everyone (settings, then event, then registrations), so a rejoin and a save
 * that drops the same player wait in line instead of deadlocking. A save in
 * progress makes this wait for it, as the trigger's lock would.
 */
const LOCK_EVENT_FOR_SIGNUP = "select 1 from public.tournaments where id = $1::text for share";

/**
 * The event as a sign-up needs it, in one statement after the lock (a new
 * snapshot, so it sees every sign-up committed before the lock was ours):
 * its public status, its sign-ups (every status) and the confirmed ones, and
 * this phone's sign-up for it, found through the player the phone belongs to.
 */
const READ_SIGNUP = `
  select t.state ->> 'status' as status,
         (select count(*) from public.registrations r where r.event_id = $1::text and r.source = 'signup')::int as rows,
         (select count(*) from public.registrations r
           where r.event_id = $1::text and r.source = 'signup' and r.status = 'confirmed')::int as confirmed,
         (select jsonb_build_object('id', r.id, 'status', r.status)
            from public.registrations r join public.players p on p.id = r.player_id
           where r.event_id = $1::text and r.source = 'signup' and p.phone_key = $2::text) as existing
    from public.tournaments t
   where t.id = $1::text`;

/**
 * The player a phone belongs to, added when the phone is new. A returning
 * phone keeps its row as it is: anyone can type any phone. When another
 * transaction adds the same phone at the same moment (a sign-up for another
 * event), the insert waits for it and does nothing; this statement's snapshot
 * cannot see that row, so the sign-up finds the player in the next statement
 * (ADD_REGISTRATION), whose snapshot can.
 */
const ADD_PLAYER = `
  insert into public.players (name, phone, phone_key, email) values ($1::text, $2::text, $3::text, $4::text)
  on conflict (phone_key) do nothing`;

/**
 * A new sign-up, for the player the phone belongs to. Sent right after
 * ADD_PLAYER in the same round trip, as a statement of its own: its snapshot
 * is new, so it finds the player whether ADD_PLAYER added them or another
 * sign-up (for another event) added them at the same moment and ADD_PLAYER
 * waited for it to commit. If the player were somehow not there, player_id
 * would be null and the insert would fail (not null), so the transaction
 * commits nothing rather than a sign-up without a player. `source` is left to
 * its default, 'signup'. The time is the database's clock when the row is
 * written (clock_timestamp, not the transaction's start), so the line follows
 * the order sign-ups got through the lock.
 */
const ADD_REGISTRATION = `
  insert into public.registrations (event_id, player_id, name, phone, email, fargo_id, fargo_rating, skill, status, created_at)
  values ($1::text, (select id from public.players where phone_key = $9::text), $2::text, $3::text, $4::text, $5::text, $6::int, $7::int, $8::text, clock_timestamp())
  returning id`;

/** A withdrawn sign-up coming back, to the back of the line. Only a withdrawn row is changed. */
const REJOIN = `
  update public.registrations
     set status = $2::text, name = $3::text, phone = $4::text, email = $5::text,
         fargo_id = $6::text, fargo_rating = $7::int, skill = $8::int, created_at = clock_timestamp()
   where id = $1::uuid and source = 'signup' and status = 'withdrawn'`;

/** A private code for a sign-up written in this transaction (0018), sent with the writes and the commit. */
const ISSUE_CODE = "select public.server_signup_code($1::uuid) as code";

/** The same for a new sign-up, found by its event and its player's phone key (one sign-up per player and event). */
const ISSUE_NEW_CODE = `
  select public.server_signup_code(
    (select r.id from public.registrations r join public.players p on p.id = r.player_id
      where r.event_id = $1::text and p.phone_key = $2::text)) as code`;

/**
 * Whether the database has 0018's code function, read with the lock (no lock
 * of its own). A database without 0018 still takes the sign-up, with no code.
 * Asked rather than catching the call's error: postgres.js fails the whole
 * transaction once any statement in it has failed, even one rolled back to a
 * savepoint, so a missing function would lose the sign-up itself (staging
 * before 0018, Dec 17). It also keeps the writes and the commit in one round
 * trip. to_regprocedure answers null for a missing function and never errors.
 */
const HAS_CODE = "select to_regprocedure('public.server_signup_code(uuid)') is not null as has_code";

/** The key hash and the kind of event, read without a lock before a director's change. */
const READ_KEY_AND_KIND =
  "select k.key_hash, t.state ->> 'kind' as kind from public.tournaments t left join public.tournament_keys k on k.id = t.id where t.id = $1::text";

/**
 * The director's list, as load_registrations builds it (0002_signups.sql,
 * with 0011_signup_codes.sql's cancelledAt): closed and no cap when there is no
 * settings row, and every sign-up (never a typed-in player), any status, in
 * line order. One statement, one snapshot. withdrawn_by and withdrawn_at need
 * no grant of their own: 0014 grants select on the whole table. They are read
 * through to_jsonb(e), not by name, so a database without 0011 (staging until
 * it runs) still answers the list, with no cancels in it, instead of failing
 * with "column does not exist" (42703).
 */
const READ_SIGNUP_LIST = `
  select coalesce((select s.open from public.signup_settings s where s.event_id = $1::text), false) as open,
         (select s.cap from public.signup_settings s where s.event_id = $1::text) as cap,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', e.id,
               'playerId', e.player_id,
               'name', e.name,
               'phone', e.phone,
               'email', e.email,
               'fargoId', e.fargo_id,
               'fargoRating', e.fargo_rating,
               'skill', e.skill,
               'status', e.status,
               'at', (extract(epoch from e.created_at) * 1000)::bigint,
               'cancelledAt', case when e.status = 'withdrawn' and to_jsonb(e) ->> 'withdrawn_by' = 'player'
                                   then (extract(epoch from (to_jsonb(e) ->> 'withdrawn_at')::timestamptz) * 1000)::bigint end
             ) order by e.created_at, e.id)
             from public.registrations e
            where e.event_id = $1::text and e.source = 'signup'
         ), '[]'::jsonb) as registrations`;

/**
 * Makes the event's settings row when it has none. Taking no lock on a row
 * that is already there; LOCK_SIGNUP_SETTINGS takes it right after, so a
 * director's change locks the row the same way a sign-up does.
 */
const ADD_SIGNUP_SETTINGS = "insert into public.signup_settings (event_id, open, cap) values ($1::text, $2::boolean, $3::int) on conflict (event_id) do nothing";

const PUT_SIGNUP_SETTINGS = "update public.signup_settings set open = $2::boolean, cap = $3::int where event_id = $1::text";

/** One sign-up's name, phone and email, with its audit entry (0230). Only a sign-up of this event, never a typed-in player. */
const EDIT_DETAILS = "select public.server_signup_edit($1::text, $2::uuid, $3::text, $4::text, $5::text) as edited";

/** A claim code for one typed-in player of this event, and its removal (0239). */
const ISSUE_CLAIM_CODE = "select public.server_claim_code_issue($1::text, $2::text, $3::text, $4::integer) as r";
const UNDO_CLAIM = "select public.server_claim_undo($1::text, $2::text) as r";

/** One team request's details, with its audit entry (0230). Only a request of this event. */
const EDIT_TEAM_REQUEST = "select public.server_team_request_edit($1::text, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::jsonb) as edited";

/** One sign-up's status. Only a sign-up of this event: an id from another event, or a typed-in player, changes nothing. */
const SET_STATUS = "update public.registrations set status = $3::text where id = $2::uuid and event_id = $1::text and source = 'signup'";

/**
 * The confirmed count and the waiting list, read after the lock. When each
 * joined the line comes in microseconds (created_at's precision), so the
 * order the rule sorts by is exactly the database's.
 */
const READ_LINE = `
  select (select count(*) from public.registrations r
           where r.event_id = $1::text and r.source = 'signup' and r.status = 'confirmed')::int as confirmed,
         coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'at', (extract(epoch from r.created_at) * 1000000)::bigint))
                     from public.registrations r
                    where r.event_id = $1::text and r.source = 'signup' and r.status = 'waitlisted'), '[]'::jsonb) as waiting`;

/** Confirms the waitlisted sign-ups the rule picked. The ids come as one jsonb parameter. */
const PROMOTE = `
  update public.registrations set status = 'confirmed'
   where event_id = $1::text and source = 'signup' and status = 'waitlisted'
     and id in (select jsonb_array_elements_text($2::jsonb -> 'ids')::uuid)`;

/** The counters as the jsonb parameter COUNT and LIMIT read. Refuses a bucket given twice: one statement cannot add to one row twice. */
function counterParam(counters: Counter[]) {
  if (new Set(counters.map((c) => c.bucket)).size !== counters.length) throw new Error("a bucket is counted twice in one request");
  return counters.map((c) => ({ bucket: c.bucket, window_start: c.windowStart.toISOString(), window_end: c.windowEnd.toISOString() }));
}

/** Each counter's count from a bucket-to-count map, in the counters' order. */
function countsOf(counters: Counter[], byBucket: Record<string, unknown>): number[] {
  return counters.map((c) => {
    const count = Number(byBucket[c.bucket]);
    if (!Number.isInteger(count)) throw new Error("a counter was not counted");
    return count;
  });
}

async function count(sql: Sql, counters: Counter[]): Promise<number[]> {
  if (counters.length === 0) return [];
  const { rows } = await sql.query<{ bucket: string; count: number }>(COUNT, [{ counters: counterParam(counters) }]);
  return countsOf(counters, Object.fromEntries(rows.map((r) => [r.bucket, r.count])));
}

/** One limit check (LIMIT) on the transaction `sql`; with `commit`, its last step (see Sql.batch). */
async function runLimit(sql: Sql, check: LimitCheck, commit = false): Promise<LimitState> {
  const param = {
    counters: counterParam(check.counters),
    blocks: check.blocks,
    now: check.now.toISOString(),
    sweepBefore: check.sweepBefore.toISOString(),
    sweepBatch: check.sweepBatch,
  };
  const [{ rows }] = await send(sql, [{ text: LIMIT, params: [param] }], commit);
  const row = rows[0] as { counts: Record<string, unknown> | null; blocked_until: Date | string | null } | undefined;
  const until = row?.blocked_until ?? null;
  return { counts: countsOf(check.counters, row?.counts ?? {}), blockedUntil: until === null ? null : new Date(until) };
}

// ---------------------------------------------------------------------------
// Venue access (slice 5). Box 8 (decision log RUNDEC-55, #48): the server's
// login has no table in the venue schema. Every read and write here is a call
// to one of 0017's approved functions in public, each of which takes the
// verified caller (the acting user) and checks their venue role itself. Every
// call names its venue, so a member, an invite or a role of another venue is
// never read or changed through it.
// ---------------------------------------------------------------------------

const VENUE_COLUMNS =
  "id::text as id, name, timezone, currency, tax_rate_bp, day_cutoff_hour, peak_days, peak_start_hour, peak_end_hour";

/** The caller's own role at a venue (null: not on its staff). */
const READ_ROLE = "select public.server_venue_role($1::uuid, $2::uuid) as role";

/**
 * Locks the venue's row (`for no key update`) and reads it and the caller's
 * role again, for an owner or a manager. It takes turns with every other
 * change through the server and with keep_an_owner's `for update`, but not
 * with the `key share` a foreign key check takes. The old accept_invite locks
 * the invite and then checks its new staff row's foreign key against the
 * venue; with `for update` here, a route holding the venue and waiting for
 * that invite, and accept_invite holding the invite and waiting for the
 * venue, would wait on each other in opposite orders. For anyone else the
 * function locks nothing and answers only their role, with no settings.
 */
const LOCK_VENUE = `select ${VENUE_COLUMNS}, role from public.server_venue_lock($1::uuid, $2::uuid)`;

const MEMBER_ROLE = "select public.server_venue_member_role($1::uuid, $2::uuid, $3::uuid) as role";

const COUNT_OWNERS = "select public.server_venue_owners($1::uuid, $2::uuid) as owners";

/** Whether the venue has a rate, and a session or tab still open: what check_venue and keep_open_currency refuse a currency change for. */
const CURRENCY_USE = "select rates, open from public.server_venue_currency_use($1::uuid, $2::uuid)";

const PUT_VENUE = `
  select ${VENUE_COLUMNS}
    from public.server_venue_put_settings($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::int, $7::int, $8::jsonb -> 'days', $9::int, $10::int)`;

const ADD_VENUE = `select ${VENUE_COLUMNS} from public.server_venue_create($1::uuid, $2::text, $3::text)`;

const SET_ROLE = "select public.server_venue_set_role($1::uuid, $2::uuid, $3::uuid, $4::text) as done";

const REMOVE_MEMBER = "select public.server_venue_remove_member($1::uuid, $2::uuid, $3::uuid) as done";

const ADD_INVITE = "select public.server_venue_add_invite($1::uuid, $2::uuid, $3::text, $4::text, $5::timestamptz)::text as id";

const ADD_EMAIL_INVITE =
  "select public.server_venue_add_email_invite($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::timestamptz)::text as id";

/** Under the invite's lock: whether the caller may take it by address (0102). */
const INVITE_EMAIL = "select matches from public.server_invite_email_check($1::uuid, $2::uuid)";

const CANCEL_INVITE = "select public.server_venue_cancel_invite($1::uuid, $2::uuid, $3::uuid) as done";

/** An invite by its token's hash, its venue locked first and then the invite, with whether the caller is on that venue's staff. */
const LOCK_INVITE = `
  select id::text as id, venue_id::text as venue_id, role, accepted_at, expires_at, already_staff
    from public.server_invite_lock($1::text, $2::uuid)`;

/** Joins and uses the invite up. False: the caller is on the staff already (nothing written). */
const USE_INVITE = "select public.server_invite_accept($1::uuid, $2::uuid, $3::timestamptz) as joined";

type VenueReadRow = {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  tax_rate_bp: number;
  day_cutoff_hour: number;
  peak_days: number[] | string | null;
  peak_start_hour: number | null;
  peak_end_hour: number | null;
};

/** An int[] as either driver hands it back: an array, or Postgres's text form ("{1,5}") when the type is not parsed. */
const intArray = (x: number[] | string | null): number[] =>
  Array.isArray(x) ? x.map(Number) : typeof x === "string" ? x.replace(/[{}]/g, "").split(",").filter(Boolean).map(Number) : [];

const venueOf = (r: VenueReadRow): VenueRow => ({
  id: r.id,
  name: r.name,
  timezone: r.timezone,
  currency: r.currency,
  taxRateBp: Number(r.tax_rate_bp),
  dayCutoffHour: Number(r.day_cutoff_hour),
  peakDays: intArray(r.peak_days),
  peakStartHour: r.peak_start_hour ?? null,
  peakEndHour: r.peak_end_hour ?? null,
});

const dateOf = (x: Date | string | null): Date | null => (x === null || x === undefined ? null : new Date(x));

async function readRole(sql: Sql, venueId: string, userId: string): Promise<string | null> {
  const { rows } = await sql.query<{ role: string | null }>(READ_ROLE, [venueId, userId]);
  return rows[0]?.role ?? null;
}

const done = (rows: { done: boolean | null }[]) => rows[0]?.done === true;

/** The writes at one venue, each made as `userId` (the verified caller), whose role the function checks again. */
function venueWriter(sql: Sql, venueId: string, userId: string): VenueWriter {
  return {
    async memberRole(memberId) {
      const { rows } = await sql.query<{ role: string | null }>(MEMBER_ROLE, [venueId, userId, memberId]);
      return rows[0]?.role ?? null;
    },
    async owners() {
      const { rows } = await sql.query<{ owners: number }>(COUNT_OWNERS, [venueId, userId]);
      return Number(rows[0]?.owners ?? 0);
    },
    async currencyUse() {
      const { rows } = await sql.query<{ rates: boolean; open: boolean }>(CURRENCY_USE, [venueId, userId]);
      return { rates: rows[0]?.rates === true, open: rows[0]?.open === true };
    },
    async putSettings(v) {
      const { rows } = await sql.query<VenueReadRow>(PUT_VENUE, [
        venueId,
        userId,
        v.name,
        v.timezone,
        v.currency,
        v.taxRateBp,
        v.dayCutoffHour,
        { days: v.peakDays },
        v.peakStartHour,
        v.peakEndHour,
      ]);
      if (!rows[0]) throw new Error("the venue is missing under the lock");
      return venueOf(rows[0]);
    },
    async setRole(memberId, role) {
      return done((await sql.query<{ done: boolean | null }>(SET_ROLE, [venueId, userId, memberId, role])).rows);
    },
    async remove(memberId) {
      return done((await sql.query<{ done: boolean | null }>(REMOVE_MEMBER, [venueId, userId, memberId])).rows);
    },
    async addInvite({ role, tokenHash, createdBy, expiresAt }) {
      if (createdBy !== userId) throw new Error("an invite is made by the caller");
      const { rows } = await sql.query<{ id: string }>(ADD_INVITE, [venueId, userId, role, tokenHash, expiresAt.toISOString()]);
      return rows[0].id;
    },
    async addEmailInvite({ role, email, tokenHash, createdBy, expiresAt }) {
      if (createdBy !== userId) throw new Error("an invite is made by the caller");
      const { rows } = await sql.query<{ id: string | null }>(ADD_EMAIL_INVITE, [venueId, userId, role, email, tokenHash, expiresAt.toISOString()]);
      return rows[0]?.id ?? null;
    },
    async cancelInvite(inviteId) {
      return done((await sql.query<{ done: boolean | null }>(CANCEL_INVITE, [venueId, userId, inviteId])).rows);
    },
  };
}

/**
 * A sign-up's writes. Each is the transaction's last step: its statements and
 * the commit go in one round trip, so the event's lock is held for one round
 * trip in all (the read's answer coming back, and these going out), not one
 * per statement.
 */
function signupWriter(sql: Sql, id: string, withCode: boolean): SignupWriter {
  return {
    async add(person, status) {
      const [, added, issued] = await send(
        sql,
        [
          { text: ADD_PLAYER, params: [person.name, person.phone, person.phoneKey, person.email] },
          {
            text: ADD_REGISTRATION,
            params: [id, person.name, person.phone, person.email, person.fargoId, person.fargoRating, person.skill, status, person.phoneKey],
          },
          // The new sign-up's private code (0018), found by the event and the phone's player in a
          // statement of its own, so it sees the row the statement before it wrote.
          ...(withCode ? [{ text: ISSUE_NEW_CODE, params: [id, person.phoneKey] }] : []),
        ],
        true,
      );
      if (added.count !== 1) throw new Error("the sign-up was not added");
      return withCode ? ((issued?.rows[0] as { code: string | null } | undefined)?.code ?? null) : null;
    },
    async rejoin(registrationId, person, status) {
      const [{ count }, issued] = await send(
        sql,
        [
          { text: REJOIN, params: [registrationId, status, person.name, person.phone, person.email, person.fargoId, person.fargoRating, person.skill] },
          ...(withCode ? [{ text: ISSUE_CODE, params: [registrationId] }] : []),
        ],
        true,
      );
      if (count !== 1) throw new Error("the withdrawn sign-up changed under the lock");
      return withCode ? ((issued?.rows[0] as { code: string | null } | undefined)?.code ?? null) : null;
    },
    // Read with the lock (HAS_CODE), so the "listed" answer costs no round trip.
    async codesReady() {
      return withCode;
    },
  };
}

type SummaryReadRow = {
  open: boolean;
  cap: number | null;
  name: string | null;
  date: string | null;
  start_time: string | null;
  entry_fee: unknown;
  status: string | null;
  confirmed: string[];
  waitlisted: number;
};

/** Whether this database has 0247's read. to_regprocedure answers null for a missing function and never errors. */
const HAS_EVENT_HALL = "select to_regprocedure('public.server_event_hall_public(text)') is not null as has";

/**
 * 0247's read on the transaction `sql`, each field copied one by one, so nothing else the
 * function might answer later slips into the public pages. Null before 0247 is applied, so
 * this code can ship before the migration runs.
 */
async function readEventHall(sql: Sql, id: string): Promise<EventHallRow | null> {
  const has = await sql.query<{ has: boolean }>(HAS_EVENT_HALL);
  if (!has.rows[0]?.has) return null;
  const { rows } = await sql.query<{ hall: Record<string, unknown> | null }>("select public.server_event_hall_public($1::text) as hall", [id]);
  const h = rows[0]?.hall;
  if (!h || typeof h.id !== "string" || typeof h.name !== "string") return null;
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  return { id: h.id, name: h.name, addressLine: text(h.addressLine), city: text(h.city), region: text(h.region) };
}

/** signup_info's read (READ_SIGNUP_SUMMARY) on the transaction `sql`. */
async function readSummary(sql: Sql, id: string): Promise<SignupSummaryRow | null> {
  const { rows } = await sql.query<SummaryReadRow>(READ_SIGNUP_SUMMARY, [id]);
  return summaryOf(rows[0]);
}

/** A READ_SIGNUP_SUMMARY row as the summary, or null when the event takes no sign-ups. */
function summaryOf(row: SummaryReadRow | undefined): SignupSummaryRow | null {
  if (!row) return null;
  return {
    open: row.open,
    cap: row.cap ?? null,
    name: row.name ?? null,
    date: row.date ?? null,
    startTime: row.start_time ?? null,
    entryFee: row.entry_fee ?? null,
    status: row.status ?? null,
    confirmed: row.confirmed,
    waitlisted: Number(row.waitlisted),
  };
}

const settingsOf = (row: { open: boolean; cap: number | null } | undefined) => (row ? { open: row.open, cap: row.cap ?? null } : null);

type LineRow = { confirmed: number; waiting: { id: string; at: number | string }[] };

const lineOf = (row: LineRow | undefined): SignupLine => ({
  confirmed: Number(row?.confirmed ?? 0),
  waiting: (row?.waiting ?? []).map((w) => ({ id: w.id, at: Number(w.at) })),
});

/** A jsonb answer as an object: postgres.js and PGlite parse jsonb; a string is parsed once. */
const jsonOf = <T>(x: unknown): T | null => (typeof x === "string" ? (JSON.parse(x) as T) : ((x ?? null) as T | null));

function signupAdminWriter(sql: Sql, id: string): SignupAdminWriter {
  return {
    async setStatus(registrationId, status) {
      const [locked, , set, line] = await send(sql, [
        { text: LOCK_SIGNUP_SETTINGS, params: [id] },
        { text: LOCK_EVENT_FOR_SIGNUP, params: [id] },
        { text: SET_STATUS, params: [id, registrationId, status] },
        { text: READ_LINE, params: [id] },
      ]);
      return {
        settings: settingsOf(locked.rows[0] as { open: boolean; cap: number | null } | undefined),
        changed: set.count === 1,
        line: lineOf(line.rows[0] as LineRow | undefined),
      };
    },
    async editDetails(registrationId, details) {
      const [, , edited] = await send(
        sql,
        [
          { text: LOCK_SIGNUP_SETTINGS, params: [id] },
          { text: LOCK_EVENT_FOR_SIGNUP, params: [id] },
          { text: EDIT_DETAILS, params: [id, registrationId, details.name, details.phone, details.email] },
        ],
        true,
      );
      const answer = (edited.rows[0] as { edited: { found: boolean; fields: string[] } } | undefined)?.edited;
      if (!answer) throw new Error("the sign-up correction gave no answer");
      return { found: answer.found === true, fields: Array.isArray(answer.fields) ? answer.fields : [] };
    },
    count: (counters) => count(sql, counters),
    async issueClaimCode(entryId, hash, seconds) {
      const { rows } = await sql.query<{ r: unknown }>(ISSUE_CLAIM_CODE, [id, entryId, hash, seconds]);
      const r = jsonOf<{ status?: unknown; name?: unknown; expiresAt?: unknown }>(rows[0]?.r);
      if (r?.status === "issued") return { status: "issued", name: String(r.name ?? ""), expiresAt: new Date(String(r.expiresAt)).toISOString() };
      if (r?.status === "signed-up" || r?.status === "not-found") return { status: r.status };
      throw new Error("making a claim code gave no answer");
    },
    async undoClaim(entryId) {
      const { rows } = await sql.query<{ r: unknown }>(UNDO_CLAIM, [id, entryId]);
      const status = jsonOf<{ status?: unknown }>(rows[0]?.r)?.status;
      if (status === "done" || status === "signed-up" || status === "not-found") return status;
      throw new Error("removing a claim gave no answer");
    },
    async editTeamRequest(requestId, team) {
      const [edited] = await send(
        sql,
        [{ text: EDIT_TEAM_REQUEST, params: [id, requestId, team.teamName, team.captainName, team.captainPhone, team.email, JSON.stringify(team.players)] }],
        true,
      );
      const answer = (edited.rows[0] as { edited: { found: boolean; fields: string[] } } | undefined)?.edited;
      if (!answer) throw new Error("the team request correction gave no answer");
      return { found: answer.found === true, fields: Array.isArray(answer.fields) ? answer.fields : [] };
    },
    async putSettings(open, cap) {
      const [, , , put, line] = await send(sql, [
        { text: ADD_SIGNUP_SETTINGS, params: [id, open, cap] },
        { text: LOCK_SIGNUP_SETTINGS, params: [id] },
        { text: LOCK_EVENT_FOR_SIGNUP, params: [id] },
        { text: PUT_SIGNUP_SETTINGS, params: [id, open, cap] },
        { text: READ_LINE, params: [id] },
      ]);
      if (put.count !== 1) throw new Error("the sign-up settings row is missing under the lock");
      return lineOf(line.rows[0] as LineRow | undefined);
    },
    async finish(promote, options = {}) {
      const statements: Statement[] = [];
      if (promote.length > 0) statements.push({ text: PROMOTE, params: [id, { ids: promote }] });
      if (options.summary) statements.push({ text: READ_SIGNUP_SUMMARY, params: [id] });
      const results = await send(sql, statements, true);
      if (promote.length > 0 && results[0].count !== promote.length) throw new Error("a sign-up left the waiting list under the lock");
      return options.summary ? summaryOf(results.at(-1)?.rows[0] as SummaryReadRow | undefined) : null;
    },
  };
}

type SignupReadRow = { status: string | null; rows: number; confirmed: number; existing: { id: string; status: string } | null };

function writer(sql: Sql, id: string, locked: LockedEvent | null): LockedEventWriter {
  return {
    async create({ keyHash, state, priv, saveId, saveHash }) {
      if (locked) throw new Error("create on an event that exists");
      await sql.query("insert into public.tournaments (id, state, rev) values ($1::text, $2::jsonb, 1)", [id, state]);
      await sql.query(
        "insert into public.tournament_keys (id, key_hash, private, last_save_id, last_save_hash) values ($1::text, $2::text, $3::jsonb, $4::text, $5::text)",
        [id, keyHash, priv, saveId, saveHash],
      );
    },
    async update({ rev, state, priv, saveId, saveHash }) {
      if (!locked || rev !== locked.rev + 1) throw new Error("update out of order");
      // The revision is checked again in SQL: even under the lock, a write never skips or repeats one.
      const t = await sql.query("update public.tournaments set state = $2::jsonb, updated_at = now(), rev = $3::int where id = $1::text and rev = $4::int", [
        id,
        state,
        rev,
        locked.rev,
      ]);
      if (t.count !== 1) throw new Error("the locked revision changed");
      const k = await sql.query("update public.tournament_keys set private = $2::jsonb, last_save_id = $3::text, last_save_hash = $4::text where id = $1::text", [
        id,
        priv,
        saveId,
        saveHash,
      ]);
      if (k.count !== 1) throw new Error("the event has no key row");
    },
    count: (counters) => count(sql, counters),
  };
}

type ReadRow = { key_hash: string | null; rev: number; last_save_id: string | null; last_save_hash: string | null };

async function read(sql: Sql, id: string): Promise<LockedEvent | null> {
  const { rows } = await sql.query<ReadRow>(READ, [id]);
  const row = rows[0];
  return row ? { keyHash: row.key_hash ?? null, rev: Number(row.rev), lastSaveId: row.last_save_id ?? null, lastSaveHash: row.last_save_hash ?? null } : null;
}

/** Throws `e` again, as StoreUnavailable when it means the database cannot be reached or used right now. */
function rethrow(e: unknown): never {
  if (e instanceof StoreUnavailable) throw e;
  const code = unavailableCode(e);
  if (code !== null) throw new StoreUnavailable(code);
  throw e;
}

/**
 * Sends `statements` in one round trip where the driver can (Sql.batch), and
 * one by one where it can't. `commit` ends the transaction with them (see
 * Sql.batch); without batch the transaction commits when the store's
 * function returns, which is the same outcome.
 */
async function send(sql: Sql, statements: Statement[], commit = false): Promise<Result[]> {
  if (sql.batch) return sql.batch(statements, { commit });
  const results: Result[] = [];
  for (const s of statements) results.push(await sql.query(s.text, s.params));
  return results;
}

/**
 * The transaction `sql` with LIMITS sent first: in the same round trip as the
 * first statements (and the begin, in server.ts), not one of its own.
 */
function limited(sql: Sql): Sql {
  let first = true;
  const run = async (statements: Statement[], commit: boolean): Promise<Result[]> => {
    if (!first) return send(sql, statements, commit);
    first = false;
    return (await send(sql, [{ text: LIMITS }, ...statements], commit)).slice(1);
  };
  return {
    async query<T extends Row = Row>(text: string, params?: unknown[]) {
      const [result] = await run([{ text, params }], false);
      return result as Result<T>;
    },
    batch: (statements, options) => run(statements, options?.commit === true),
  };
}

/** Runs `fn` in a transaction with the same limits as a save, set in the same round trip as its first statement. */
async function guarded<T>(connection: Connection, fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await connection.transaction((sql) => fn(limited(sql)));
  } catch (e) {
    rethrow(e);
  }
}

export function storeOver(connection: Connection): Store {
  const attempt = <T>(id: string, fn: (row: LockedEvent | null, write: LockedEventWriter) => Promise<T>, beforeLock?: (row: LockedEvent | null) => T | undefined) =>
    connection.transaction(async (raw) => {
      const sql = limited(raw);
      if (beforeLock) {
        // A plain read never waits on a row lock, so this answers at once even while a save holds the row.
        const early = beforeLock(await read(sql, id));
        if (early !== undefined) return early;
      }
      await sql.query(LOCK, [id]);
      const locked = await read(sql, id);
      return fn(locked, writer(sql, id, locked));
    });

  return {
    accounts: accountStore((fn) => guarded(connection, fn)),
    venueStaff: venueStaffStore((fn) => guarded(connection, fn)),
    venues: venueFinderStore((fn) => guarded(connection, fn)),
    access: accessStore((fn) => guarded(connection, fn)),
    loadEvent(id, mayRead) {
      return guarded(connection, async (sql) => {
        const keyed = await sql.query<{ key_hash: string | null }>(READ_KEY, [id]);
        if (keyed.rows.length === 0) return null;
        if (!mayRead(keyed.rows[0].key_hash ?? null)) return "refused";
        const { rows } = await sql.query<{ private: unknown; state: unknown; rev: number }>(READ_COPIES, [id]);
        const row = rows[0];
        return row ? { priv: row.private ?? null, pub: row.state ?? null, rev: Number(row.rev) } : null;
      });
    },
    readRev(id) {
      return guarded(connection, async (sql) => {
        const { rows } = await sql.query<{ rev: number }>(READ_REV, [id]);
        return rows[0] ? Number(rows[0].rev) : null;
      });
    },
    limit(check) {
      // A request's own limit check (the wrong-key block before a director's
      // change, for one): the statement and the commit in one round trip.
      return guarded(connection, (sql) => runLimit(sql, check, true));
    },
    readSignupSummary(id) {
      return guarded(connection, (sql) => readSummary(sql, id));
    },
    readEventHall(id) {
      return guarded(connection, (sql) => readEventHall(sql, id));
    },
    readSignupSummaries(ids) {
      if (ids.length === 0) return Promise.resolve([]);
      return guarded(connection, async (sql) => {
        const results = await send(
          sql,
          ids.map((id) => ({ text: READ_SIGNUP_SUMMARY, params: [id] })),
        );
        return results.map((r) => summaryOf(r.rows[0] as SummaryReadRow | undefined));
      });
    },
    withSignupLocked(id, phoneKey, fn, beforeLock) {
      return guarded(connection, async (sql) => {
        if (beforeLock) await beforeLock((check) => runLimit(sql, check));
        // The lock and the read in one round trip: the read is its own
        // statement, after the lock, so it sees every sign-up committed before
        // the lock was ours. The writes and the commit are the next and last
        // round trip (signupWriter).
        // The event row is locked for share right after the settings row, the
        // order every way a sign-up comes back takes them (PR #131).
        const [locked, , read, codes] = await send(sql, [
          { text: LOCK_SIGNUP_SETTINGS, params: [id] },
          { text: LOCK_EVENT_FOR_SIGNUP, params: [id] },
          { text: READ_SIGNUP, params: [id, phoneKey] },
          { text: HAS_CODE },
        ]);
        const lockedRow = locked.rows[0] as { open: boolean; cap: number | null } | undefined;
        const settings = lockedRow ? { open: lockedRow.open, cap: lockedRow.cap ?? null } : null;
        const write = signupWriter(sql, id, (codes.rows[0] as { has_code?: boolean } | undefined)?.has_code === true);
        if (!settings) return fn({ settings: null, status: null, rows: 0, confirmed: 0, existing: null }, write);
        const row = read.rows[0] as SignupReadRow | undefined;
        const existing = row?.existing ?? null;
        return fn(
          {
            settings,
            status: row?.status ?? null,
            rows: Number(row?.rows ?? 0),
            confirmed: Number(row?.confirmed ?? 0),
            existing: existing ? { id: existing.id, status: existing.status as NonNullable<SignupRow["existing"]>["status"] } : null,
          },
          write,
        );
      });
    },
    loadSignups(id, mayRead) {
      return guarded(connection, async (sql) => {
        const keyed = await sql.query<{ key_hash: string | null }>(READ_KEY, [id]);
        if (keyed.rows.length === 0) return null;
        if (!mayRead(keyed.rows[0].key_hash ?? null)) return "refused";
        const { rows } = await sql.query<{ open: boolean; cap: number | null; registrations: RegistrationRow[] }>(READ_SIGNUP_LIST, [id]);
        const row = rows[0];
        return {
          open: row.open,
          cap: row.cap ?? null,
          registrations: row.registrations.map((r) => ({ ...r, at: Number(r.at), cancelledAt: r.cancelledAt == null ? null : Number(r.cancelledAt) })),
        };
      });
    },
    withSignupAdmin(id, mayChange, fn) {
      return guarded(connection, async (sql) => {
        const { rows } = await sql.query<{ key_hash: string | null; kind: string | null }>(READ_KEY_AND_KIND, [id]);
        if (rows.length === 0) return null;
        if (!mayChange(rows[0].key_hash ?? null)) return "refused";
        return fn({ kind: rows[0].kind ?? undefined }, signupAdminWriter(sql, id));
      });
    },
    createVenue({ name, timezone, userId }) {
      return guarded(connection, async (sql) => {
        await setActor(sql, userId);
        const { rows } = await sql.query<VenueReadRow>(ADD_VENUE, [userId, name, timezone]);
        return venueOf(rows[0]);
      });
    },
    withVenueLocked(venueId, userId, beforeLock, fn) {
      return guarded(connection, async (sql) => {
        // A plain read never waits on a row lock, so a caller who may not act is answered at once.
        const early = beforeLock(await readRole(sql, venueId, userId));
        if (early !== undefined) return early;
        await setActor(sql, userId);
        const { rows } = await sql.query<VenueReadRow & { role: string | null }>(LOCK_VENUE, [venueId, userId]);
        const row = rows[0];
        if (!row) return null;
        // Only an owner or a manager gets the venue (and the lock). Anyone else (demoted or
        // removed while this waited) is answered from their role as it is now; every locked
        // action needs at least a manager, so beforeLock refuses them.
        if (row.id === null) return beforeLock(row.role) ?? null;
        return fn({ venue: venueOf(row), role: row.role }, venueWriter(sql, venueId, userId));
      });
    },
    withInviteLocked(tokenHash, userId, fn) {
      return guarded(connection, async (sql) => {
        const none: InviteWriter = {
          accept: () => Promise.reject(new Error("no invite to accept")),
        };
        await setActor(sql, userId);
        const { rows } = await sql.query<{
          id: string;
          venue_id: string;
          role: string;
          accepted_at: Date | string | null;
          expires_at: Date | string;
          already_staff: boolean;
        }>(LOCK_INVITE, [tokenHash, userId]);
        const row = rows[0];
        if (!row) return fn(null, none);
        const byEmail = await sql.query<{ matches: boolean | null }>(INVITE_EMAIL, [row.id, userId]);
        const invite: LockedInvite = {
          id: row.id,
          venueId: row.venue_id,
          role: row.role,
          acceptedAt: dateOf(row.accepted_at),
          expiresAt: dateOf(row.expires_at) as Date,
          alreadyStaff: row.already_staff === true,
          emailMatches: byEmail.rows[0]?.matches === true,
        };
        return fn(invite, {
          async accept(at) {
            const used = await sql.query<{ joined: boolean | null }>(USE_INVITE, [invite.id, userId, at.toISOString()]);
            return used.rows[0]?.joined === true;
          },
        });
      });
    },
    practice: practiceStoreOver(connection, guarded),
    async withEventLocked(id, fn, beforeLock) {
      try {
        try {
          return await attempt(id, fn, beforeLock);
        } catch (e) {
          // Two first saves of one id: the second insert waited for the first, then hit its key.
          if (codeOf(e) !== UNIQUE_VIOLATION) throw e;
          return await attempt(id, fn, beforeLock);
        }
      } catch (e) {
        rethrow(e);
      }
    },
  };
}
