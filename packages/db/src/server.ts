// The store over a real Postgres connection, for the server routes only.
// Never import this from code that runs in a browser or on a phone: it holds
// the server's database login (ESLint refuses the import in client code).
//
// This is the one module that knows how the server reaches the database. If a
// custom role cannot connect through Supabase's pooled connection, this is the
// file that changes (see docs/decisions/0006-logic-in-repo.md, "Fallback").

import postgres from "postgres";
import { storeOver, type Connection, type Sql, type Store } from "./store.ts";

export { StoreUnavailable, type LockedEvent, type LockedEventWriter, type EventWrite, type Store } from "./store.ts";

/** The server's only database setting. Server-only: never NEXT_PUBLIC_, never in the repo. */
export const DATABASE_URL_VARIABLE = "RUNOUT_DATABASE_URL";

/**
 * A store on `url` (postgres://runout_server:...@host:port/postgres) or on
 * driver options (tests use a Unix socket). One connection per server
 * instance: serverless instances are many, and the pool on the database side
 * is small. Prepared statements are off, as Supabase's transaction pooler needs.
 */
export function postgresStore(target: string | postgres.Options<Record<string, never>>): Store {
  const options = { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 5, onnotice: () => {} } as const;
  const client = typeof target === "string" ? postgres(target, options) : postgres({ ...options, ...target });
  const connection: Connection = {
    async transaction(fn) {
      const result = await client.begin(async (tx) => {
        const sql: Sql = {
          async query(text, params = []) {
            const rows = await tx.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
            return { rows: [...rows] as never[], count: rows.count };
          },
        };
        return fn(sql);
      });
      return result as Awaited<ReturnType<typeof fn>>;
    },
  };
  return storeOver(connection);
}

let warned = false;

/**
 * The store the server routes use, from RUNOUT_DATABASE_URL, or null when the
 * variable is missing or is not a postgres:// address. Null means the routes
 * answer "use-legacy" and never reach a database: the server fails closed and
 * the app keeps saving through the old function. The reason is logged once,
 * without the value.
 */
export function storeFromEnv(env: Record<string, string | undefined> = process.env): Store | null {
  const url = env[DATABASE_URL_VARIABLE];
  const problem = !url ? "is not set" : !/^postgres(ql)?:\/\//.test(url) ? "is not a postgres:// address" : null;
  if (problem) {
    if (!warned) console.warn(`${DATABASE_URL_VARIABLE} ${problem}: the /api/v1 routes answer use-legacy and reach no database.`);
    warned = true;
    return null;
  }
  return postgresStore(url as string);
}
