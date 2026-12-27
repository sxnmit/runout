// The store over a real Postgres connection, for the server routes only.
// Never import this from code that runs in a browser or on a phone: it holds
// the server's database login. `server-only` makes Next.js refuse to build a
// client bundle that reaches this file, even through another module, and
// ESLint refuses direct imports in client code. Node runs it only with
// `--conditions=react-server` (the test scripts and the races job pass it).
//
// This is the one module that knows how the server reaches the database. If a
// custom role cannot connect through Supabase's pooled connection, this is the
// file that changes (see docs/decisions/0006-logic-in-repo.md, "Fallback").

import "server-only";
import postgres from "postgres";
import { StoreUnavailable, storeOver, type Connection, type Result, type Row, type Sql, type Statement, type Store } from "./store.ts";
import { rankingsStoreOver, type RankingsStore } from "./rankings-store.ts";
import { membershipsStoreOver, type MembershipsStore } from "./memberships-store.ts";
export type { DrillRow, DrillWrite, LoggedScoreRow, PracticeStore, PracticeWriter, ScoreRow, SessionRow, SessionWrite } from "./practice.ts";

export {
  StoreUnavailable,
  type Connection,
  type Sql,
  unavailableCode,
  type Counter,
  type LimitCheck,
  type LimitState,
  type LoadedEvent,
  type LockedEvent,
  type LockedEventWriter,
  type EventWrite,
  type RegistrationRow,
  type SignupAdminEvent,
  type SignupAdminWriter,
  type ClaimCodeIssue,
  type SignupLine,
  type SignupList,
  type SignupPerson,
  type SignupRow,
  type SignupSummaryRow,
  type SignupWriter,
  type Store,
  type InviteWriter,
  type LockedInvite,
  type LockedVenue,
  type VenueRow,
  type VenueSettingsWrite,
  type VenueWriter,
} from "./store.ts";
export type {
  VenueDetailRow,
  VenueEventRow,
  VenueEventWrite,
  VenueFinderStore,
  VenueFoundRow,
  VenueProfileRow,
  VenueLinkStatus,
  VenueProfileWrite,
} from "./venue-finder-store.ts";
export type {
  AccountConsentRow,
  AccountRow,
  AccountStore,
  AuditEntryRow,
  AuditFilter,
  AuditPageEntryRow,
  AuditPageRow,
  PlayerClaimResult,
  EmailBegin,
  FoundAccountRow,
  LinkResult,
  LinkedPlayerRow,
  SignInEmailRow,
} from "./accounts-store.ts";
export type {
  DuplicateGroupRow,
  MergeClashRow,
  MergeMovedRow,
  MergeMovesRow,
  MergePlanRow,
  MergeResultRow,
  PlayerCardRow,
  PlayerDetailRow,
  PlayerEventRow,
  PlayerKind,
  PlayerMergeStore,
} from "./player-merge-store.ts";
export type { AccessKind, AccessList, AccessScope, AccessStore, ClaimResult, DeviceKind, DeviceRow, GrantResult, OwnedRow, RecoverResult, RecoveredThing } from "./access-store.ts";
export type { InvitePeekRow, InviteRow, MyVenueRow, StaffRow, VenueStaffStore } from "./venue-staff-store.ts";
export { rankingsStoreOver, type AppealRow, type CorrectionRecord, type EventMatchWrite, type RankingsPlayer, type RankingsStore, type RankingsTx, type RatedMatchRow } from "./rankings-store.ts";

export {
  membershipsStoreOver,
  type HallAnswerStatus,
  type HallAskStatus,
  type HallLinkStatus,
  type HallRequestRow,
  type HallRequestStatus,
  type HallState,
  type HallUnlinkStatus,
  type HistoryAction,
  type MemberListRow,
  type MembershipRow,
  type MembershipsStore,
  type MembershipsTx,
  type PlanChange,
  type VenueEventRow as MembershipVenueEventRow,
} from "./memberships-store.ts";

/** The server's only database setting. Server-only: never NEXT_PUBLIC_, never in the repo. */
export const DATABASE_URL_VARIABLE = "RUNOUT_DATABASE_URL";

/**
 * The longest one save's transaction may take on this side, from asking for
 * the connection to the commit. The database's own statement and lock
 * timeouts (3 s and 2 s, store.ts) cannot fire when the database or the
 * network has gone silent, so this is the backstop: past it the connection is
 * ended, the save answers 503 unavailable, and the next save opens a new one.
 */
export const TIME_LIMIT_MS = 6000;

type Options = postgres.Options<Record<string, never>>;

/** Postgres's `text` type. */
const TEXT = 25;

/**
 * Every parameter sent as text, with its type said (text): every statement
 * in store.ts casts each parameter itself ($2::jsonb, $7::int, $1::uuid), so
 * the server reads the text as that type. With a type for every parameter,
 * postgres.js sends the statement and its values in one go; with an unknown
 * type it would first ask the server to describe the statement, a round
 * trip of its own for every statement (prepared statements are off for the
 * pooler). A jsonb value goes as its JSON text, a number or boolean as its
 * text, a Date as its ISO time, null as null.
 */
export function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

const typed = (tx: postgres.ReservedSql, params: unknown[]) => params.map((p) => tx.typed(asText(p), TEXT)) as postgres.ParameterOrJSON<never>[];

/**
 * Seconds to wait before reopening the connection after a failed attempt:
 * postgres.js's own curve (0.03 s, 0.09 s, 0.27 s, 0.81 s ...) with its
 * jitter, capped at 1 s instead of 20. A save waits at most TIME_LIMIT_MS, so
 * a longer pause would only turn the next saves into 503s after the database
 * is back.
 */
export function reconnectBackoff(retries: number, random: () => number = Math.random): number {
  return (0.5 + random() / 2) * Math.min(3 ** retries / 100, 1);
}

/**
 * A store on `url` (postgres://runout_server:...@host:port/postgres) or on
 * driver options (tests use a Unix socket). One connection per server
 * instance: serverless instances are many, and the pool on the database side
 * is small. Prepared statements are off, as Supabase's transaction pooler needs.
 * A URL is read by connectionOptions (TLS on unless it says otherwise for this
 * machine) and throws when that refuses it; storeFromEnv checks first.
 */
export function postgresStore(target: string | Options, opts: { timeLimitMs?: number } = {}): Store {
  return storeOver(postgresConnection(target, opts));
}

/** The rankings routes' store over its own pooled connection (one more, as the venue app's is). */
export function postgresRankingsStore(target: string | Options, opts: { timeLimitMs?: number } = {}): RankingsStore {
  return rankingsStoreOver(postgresConnection(target, opts));
}

/** The memberships routes' store over its own pooled connection, as the rankings routes' is. */
export function membershipsStore(target: string | Options, opts: { timeLimitMs?: number } = {}): MembershipsStore {
  return membershipsStoreOver(postgresConnection(target, opts));
}

/**
 * The transactions postgresStore runs on, for stores kept in their own files
 * (packages/db/src/league): one pooled client, the same time limit and
 * reconnect rules. Throws, like postgresStore, on a string it can't use.
 */
export function postgresConnection(target: string | Options, { timeLimitMs = TIME_LIMIT_MS }: { timeLimitMs?: number } = {}): Connection {
  const options = { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 5, backoff: reconnectBackoff, onnotice: () => {} } as const;
  let fromUrl: Options | undefined;
  if (typeof target === "string") {
    const read = connectionOptions(target);
    if (!read.ok) throw new Error("not a usable connection string");
    fromUrl = read.options;
  }
  const connect = () => (typeof target === "string" ? postgres(target, { ...options, ...fromUrl }) : postgres({ ...options, ...target }));
  let client = connect();

  const run = async <T>(on: postgres.Sql, fn: (sql: Sql) => Promise<T>): Promise<T> => {
    // The transaction is ours to begin and commit, on a connection reserved
    // for it, so the begin rides with the first statements and the commit
    // with the last (Sql.batch): a sign-up holds the event's lock for one
    // round trip, not one per statement (issue #222).
    const tx = await on.reserve();
    // Where the transaction is: not begun yet, begun, or committed (or past its commit batch).
    const at: { state: "new" | "open" | "ended" } = { state: "new" };
    const batch = async (statements: Statement[], commit: boolean): Promise<Result[]> => {
      if (at.state === "ended") throw new Error("the transaction has already ended");
      const queries = statements.map((s) => tx.unsafe(s.text, typed(tx, s.params ?? [])));
      if (at.state === "new") queries.unshift(tx.unsafe("begin"));
      if (commit) queries.push(tx.unsafe("commit"));
      const opened = at.state === "new";
      at.state = commit ? "ended" : "open";
      const answers = await tx.batch(queries);
      // A commit the server answers with ROLLBACK did not commit.
      if (commit && answers.at(-1)?.command !== "COMMIT") throw new Error("the server rolled back the transaction instead of committing it");
      return answers.slice(opened ? 1 : 0, commit ? -1 : undefined).map((rows) => ({ rows: [...rows] as Row[], count: rows.count }));
    };
    const sql: Sql = {
      async query(text, params) {
        const [result] = await batch([{ text, params }], false);
        return result as never;
      },
      batch: (statements, options) => batch(statements, options?.commit === true),
    };
    try {
      const value = await fn(sql);
      if (at.state === "open") {
        at.state = "ended";
        const [done] = await tx.batch([tx.unsafe("commit")]);
        if (done.command !== "COMMIT") throw new Error("the server rolled back the transaction instead of committing it");
      }
      return value;
    } catch (e) {
      // A failed statement leaves the transaction aborted, and a failed batch
      // never reaches its commit: roll back before the connection is reused.
      // A rollback with no transaction open is only a warning. If the
      // connection is gone, the pool drops it (it is not idle).
      if (at.state !== "new") await tx.unsafe("rollback").catch(() => {});
      throw e;
    } finally {
      tx.release();
    }
  };

  const connection: Connection = {
    async transaction(fn) {
      const on = client;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // A frozen database or a dead network path: end this connection, so
          // nothing waits on it any longer, and give the next save a new client.
          if (client === on) client = connect();
          on.end({ timeout: 0 }).catch(() => {});
          reject(new StoreUnavailable("TIME_LIMIT"));
        }, timeLimitMs);
      });
      try {
        return await Promise.race([run(on, fn), timedOut]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
  return connection;
}

// Characters a connection string may hold unescaped in its user and password:
// RFC 3986's unreserved and sub-delims, and % only as the start of a %XX escape.
// The user stops at the first ":", so a ":" can only be part of the password.
const USER = /^(?:[A-Za-z0-9._~!$&'()*+,;=-]|%[0-9A-Fa-f]{2})+$/;
const PASSWORD = /^(?:[A-Za-z0-9._~!$&'()*+,;=:-]|%[0-9A-Fa-f]{2})*$/;

/** A connection string as the driver will read it. */
export type ConnectionString = { user: string; password: string; hosts: string[]; sslmode: string | null; sslrootcert: string | null };

/**
 * Query parameters that would replace part of the login or the address the
 * authority gives. postgres.js 4.3 reads a query host, port, user, password
 * and dbname before the authority (and libpq reads hostaddr), so
 * `postgres://u:p@localhost/postgres?sslmode=disable&host=db.example.com`
 * would reach db.example.com in plain text while every check here saw
 * localhost. Names as both drivers read them: lower case, after the query is
 * decoded (so `h%6Fst` counts as host).
 */
const OVERRIDES = ["host", "hostaddr", "port", "user", "password", "dbname"];

/**
 * Reads `url` the way postgres.js does: the user and password are everything
 * before the last "@" of the part between "//" and the first "/" or "?", split
 * at the first ":". Null when the driver would read it as something else or
 * with the wrong login: no user, an unescaped #, space, [, ], @ or stray % in
 * the user or password, an escape that does not decode, no host, or a query
 * parameter that replaces the host, port, login or database (OVERRIDES).
 * Never throws.
 */
export function parseConnectionString(url: string): ConnectionString | null {
  if (!/^postgres(ql)?:\/\/[^\s#]+$/.test(url)) return null;
  const rest = url.slice(url.indexOf("//") + 2);
  const end = rest.search(/[/?]/);
  const authority = end === -1 ? rest : rest.slice(0, end);
  const at = authority.lastIndexOf("@");
  if (at === -1) return null;
  const userinfo = authority.slice(0, at);
  const colon = userinfo.indexOf(":");
  const rawUser = colon === -1 ? userinfo : userinfo.slice(0, colon);
  const rawPassword = colon === -1 ? "" : userinfo.slice(colon + 1);
  if (!USER.test(rawUser) || !PASSWORD.test(rawPassword)) return null;
  const hostList = authority.slice(at + 1);
  if (!hostList) return null;
  const hosts: string[] = [];
  for (const entry of hostList.split(",")) {
    const host = /^\[([0-9A-Fa-f:.]+)\](?::\d+)?$/.exec(entry)?.[1] ?? /^([A-Za-z0-9.-]+)(?::\d+)?$/.exec(entry)?.[1];
    if (!host) return null;
    hosts.push(host.toLowerCase());
  }
  try {
    const user = decodeURIComponent(rawUser);
    const password = decodeURIComponent(rawPassword);
    const query = new URL(`postgres://x${end === -1 ? "" : rest.slice(end)}`).searchParams;
    if (OVERRIDES.some((key) => query.has(key))) return null;
    return { user, password, hosts, sslmode: query.get("sslmode"), sslrootcert: query.get("sslrootcert") };
  } catch {
    return null;
  }
}

/** True when `url` is a postgres:// connection string the driver will read as written. Never throws. */
export function isConnectionString(url: string): boolean {
  return parseConnectionString(url) !== null;
}

/** Hosts that are this machine. Only these may be reached without TLS (local tests and a local Postgres). */
const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "::1"]);

// sslmode values. allow and prefer fall back to plain text when the server
// offers no TLS, so for anything but this machine they count as disable.
const ENCRYPTED = new Set(["require", "verify-ca", "verify-full"]);
const MAY_BE_PLAIN = new Set(["disable", "allow", "prefer"]);

export type UrlOptions = { ok: true; options: Options } | { ok: false; reason: "invalid" | "unencrypted" };

/**
 * The driver options a connection string needs on top of the defaults. TLS is
 * "require" unless the string sets sslmode: postgres.js's own default is no
 * TLS at all, so a string copied without "?sslmode=require" would send the
 * login and every save in plain text. With no sslmode but an sslrootcert, it
 * is "verify-full", as libpq does: a root certificate is given to check the
 * server against. An explicit require, verify-ca or
 * verify-full is passed on (verify-ca as verify-full). disable, allow or prefer are honoured only when
 * every host is this machine (localhost, 127.0.0.1, ::1); for any other host
 * the string is refused ("unencrypted") rather than quietly upgraded, so the
 * mistake shows. The user and password are passed as parsed here, so the
 * login that was checked is the one used. Never throws.
 */
export function connectionOptions(url: string): UrlOptions {
  const parsed = parseConnectionString(url);
  if (!parsed) return { ok: false, reason: "invalid" };
  const mode = parsed.sslmode;
  const auth = { user: parsed.user, pass: parsed.password };
  if (mode === null) return { ok: true, options: { ...auth, ssl: parsed.sslrootcert ? "verify-full" : "require" } };
  // postgres.js has no verify-ca: it checks the certificate and the host name for both.
  if (ENCRYPTED.has(mode)) return { ok: true, options: { ...auth, ssl: mode === "require" ? "require" : "verify-full" } };
  if (!MAY_BE_PLAIN.has(mode)) return { ok: false, reason: "invalid" };
  if (!parsed.hosts.every((h) => THIS_MACHINE.has(h))) return { ok: false, reason: "unencrypted" };
  return { ok: true, options: { ...auth, ssl: mode === "disable" ? false : (mode as "prefer" | "allow") } };
}

let warned = false;

/**
 * The store the server routes use, from RUNOUT_DATABASE_URL, or null when the
 * variable is missing or is not a valid connection string. Null means the
 * routes answer "use-legacy" and never reach a database: the server fails
 * closed and the app keeps saving through the old function. The reason is
 * logged once, as a fixed sentence: never the value, and never an error
 * object, whose message or fields could quote it. Never throws, so a bad value
 * cannot break the module that loads it.
 */
/** A Connection for RUNOUT_DATABASE_URL, or null where storeFromEnv would answer null (it logs why). */
export function connectionFromEnv(env: Record<string, string | undefined> = process.env): Connection | null {
  const url = env[DATABASE_URL_VARIABLE];
  if (!url || !connectionOptions(url).ok) return null;
  try {
    return postgresConnection(url);
  } catch {
    return null;
  }
}

export function storeFromEnv(env: Record<string, string | undefined> = process.env): Store | null {
  const url = env[DATABASE_URL_VARIABLE];
  const read = url ? connectionOptions(url) : null;
  let store: Store | null = null;
  if (url && read?.ok) {
    try {
      store = postgresStore(url);
    } catch {
      store = null;
    }
  }
  if (store) return store;
  if (!warned) {
    const problem = !url
      ? "is not set"
      : read && !read.ok && read.reason === "unencrypted"
        ? "turns TLS off (sslmode disable, allow or prefer) for a host that is not this machine"
        : "is not a valid connection string";
    console.warn(`${DATABASE_URL_VARIABLE} ${problem}: the /api/v1 routes answer use-legacy and reach no database.`);
  }
  warned = true;
  return null;
}

/**
 * The rankings routes' store from RUNOUT_DATABASE_URL, or null (the routes
 * answer use-legacy). storeFromEnv already warns once about a missing or bad
 * value, so this says nothing; it never throws and never logs the value.
 */
export function rankingsStoreFromEnv(env: Record<string, string | undefined> = process.env): RankingsStore | null {
  const url = env[DATABASE_URL_VARIABLE];
  if (!url || !connectionOptions(url).ok) return null;
  try {
    return postgresRankingsStore(url);
  } catch {
    return null;
  }
}

/** The memberships routes' store from RUNOUT_DATABASE_URL, or null (the routes answer unavailable). Never throws, never logs the value. */
export function membershipsStoreFromEnv(env: Record<string, string | undefined> = process.env): MembershipsStore | null {
  const url = env[DATABASE_URL_VARIABLE];
  if (!url || !connectionOptions(url).ok) return null;
  try {
    return membershipsStore(url);
  } catch {
    return null;
  }
}
