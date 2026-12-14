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
import { StoreUnavailable, storeOver, type Connection, type Sql, type Store } from "./store.ts";

export { StoreUnavailable, unavailableCode, type LockedEvent, type LockedEventWriter, type EventWrite, type Store } from "./store.ts";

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

/**
 * A store on `url` (postgres://runout_server:...@host:port/postgres) or on
 * driver options (tests use a Unix socket). One connection per server
 * instance: serverless instances are many, and the pool on the database side
 * is small. Prepared statements are off, as Supabase's transaction pooler needs.
 */
export function postgresStore(target: string | Options, { timeLimitMs = TIME_LIMIT_MS }: { timeLimitMs?: number } = {}): Store {
  const options = { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 5, onnotice: () => {} } as const;
  const connect = () => (typeof target === "string" ? postgres(target, options) : postgres({ ...options, ...target }));
  let client = connect();

  const run = <T>(on: postgres.Sql, fn: (sql: Sql) => Promise<T>) =>
    on.begin(async (tx) => {
      const sql: Sql = {
        async query(text, params = []) {
          const rows = await tx.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
          return { rows: [...rows] as never[], count: rows.count };
        },
      };
      return fn(sql);
    }) as Promise<T>;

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
  return storeOver(connection);
}

// Characters a connection string may hold unescaped in its user and password:
// RFC 3986's unreserved and sub-delims, and % only as the start of a %XX escape.
const USERINFO = /^(?:[A-Za-z0-9._~!$&'()*+,;=:-]|%[0-9A-Fa-f]{2})*$/;

/**
 * True when `url` is a postgres:// connection string the driver will read as
 * written. A password with an unescaped #, space, [, @ or a stray % is read as
 * something else (or throws), so it is refused here instead of reaching the
 * database with the wrong login. Never throws.
 */
export function isConnectionString(url: string): boolean {
  if (!/^postgres(ql)?:\/\/[^\s#]+$/.test(url)) return false;
  const authority = url.slice(url.indexOf("//") + 2).split(/[/?]/)[0];
  const at = authority.lastIndexOf("@");
  const userinfo = at === -1 ? "" : authority.slice(0, at);
  if (!USERINFO.test(userinfo)) return false;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return false;
    decodeURIComponent(parsed.username);
    decodeURIComponent(parsed.password);
    return true;
  } catch {
    return false;
  }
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
export function storeFromEnv(env: Record<string, string | undefined> = process.env): Store | null {
  const url = env[DATABASE_URL_VARIABLE];
  let store: Store | null = null;
  if (url && isConnectionString(url)) {
    try {
      store = postgresStore(url);
    } catch {
      store = null;
    }
  }
  if (store) return store;
  if (!warned) {
    const problem = url ? "is not a valid connection string" : "is not set";
    console.warn(`${DATABASE_URL_VARIABLE} ${problem}: the /api/v1 routes answer use-legacy and reach no database.`);
  }
  warned = true;
  return null;
}
