// The push notification part of the store (migration 0200, PH8): one short
// transaction per call, each through one of 0200's server_push_* functions as
// runout_server, never inside a save's transaction. The server decides what
// to send; these calls save and forget a phone's token and record each
// notification once. Every parameter is cast in the SQL, because the deployed
// connection sends parameters as text; a list goes as JSON text.

import { StoreUnavailable, unavailableCode, type Connection, type Row, type Sql } from "./store.ts";

/** One notification to claim: sent at most once per event per key. */
export type PushClaim = {
  /** "table:<matchId>:<table>" or "promoted:<registrationId>". */
  key: string;
  /** The sign-ups it is for (registrations.id, lower-case uuid). */
  registrationIds: string[];
};

/** A phone to send a newly claimed notification to. */
export type PushTarget = {
  key: string;
  registrationId: string;
  token: string;
  /** The event's name from its public copy, "" when it has none. */
  eventName: string;
};

export interface PushStore {
  /**
   * Saves `token` for the live sign-up (confirmed or waitlisted, source signup) of `eventId`
   * whose private code is `code`; replaces that sign-up's earlier token. False when the code
   * matches no live sign-up of this event. server_push_token_put.
   */
  putToken(eventId: string, code: string, token: string): Promise<boolean>;
  /** Deletes that sign-up's token. False when there was none (or no such sign-up). server_push_token_delete. */
  deleteToken(eventId: string, code: string): Promise<boolean>;
  /**
   * Records each claim once (event id + key). Answers the phones to send to for the claims
   * recorded by THIS call only: a key already claimed answers nothing. server_push_claim.
   */
  claim(eventId: string, claims: PushClaim[]): Promise<PushTarget[]>;
  /** Deletes every token of the event (it ended or was cancelled). Answers how many. server_push_forget_event. */
  forgetEvent(eventId: string): Promise<number>;
  /** Deletes these tokens wherever they are (Expo said DeviceNotRegistered). Answers how many. server_push_forget_tokens. */
  forgetTokens(tokens: string[]): Promise<number>;
}

/** The function's own limits (0200): more than this in one call is split into several. */
const MAX_CLAIMS = 200;
const MAX_TOKENS = 100;

/** Short limits, as a save has: a push never holds a lock or waits long. */
const LIMITS =
  "select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)";

function rethrow(e: unknown): never {
  if (e instanceof StoreUnavailable) throw e;
  const code = unavailableCode(e);
  if (code !== null) throw new StoreUnavailable(code);
  throw e;
}

async function run<T>(connection: Connection, fn: (sql: Sql) => Promise<T>): Promise<T> {
  try {
    return await connection.transaction(async (sql) => {
      await sql.query(LIMITS);
      return fn(sql);
    });
  } catch (e) {
    rethrow(e);
  }
}

const chunks = <T>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

type ClaimRow = Row & { dedupe_key: string; registration_id: string; token: string; event_name: string | null };

export function pushStoreOver(connection: Connection): PushStore {
  return {
    putToken: (eventId, code, token) =>
      run(connection, async (sql) => {
        const { rows } = await sql.query<Row & { r: boolean }>(
          "select public.server_push_token_put($1::text, $2::text, $3::text) as r",
          [eventId, code, token],
        );
        return rows[0]?.r === true;
      }),

    deleteToken: (eventId, code) =>
      run(connection, async (sql) => {
        const { rows } = await sql.query<Row & { r: boolean }>("select public.server_push_token_delete($1::text, $2::text) as r", [eventId, code]);
        return rows[0]?.r === true;
      }),

    async claim(eventId, claims) {
      const targets: PushTarget[] = [];
      for (const part of chunks(claims, MAX_CLAIMS)) {
        const rows = await run(connection, async (sql) => {
          const result = await sql.query<ClaimRow>(
            "select dedupe_key, registration_id::text as registration_id, token, event_name from public.server_push_claim($1::text, ($2::text)::jsonb)",
            [eventId, JSON.stringify(part.map((c) => ({ key: c.key, registrationIds: c.registrationIds })))],
          );
          return result.rows;
        });
        for (const r of rows) {
          targets.push({ key: r.dedupe_key, registrationId: r.registration_id, token: r.token, eventName: r.event_name ?? "" });
        }
      }
      return targets;
    },

    forgetEvent: (eventId) =>
      run(connection, async (sql) => {
        const { rows } = await sql.query<Row & { n: number }>("select public.server_push_forget_event($1::text) as n", [eventId]);
        return Number(rows[0]?.n ?? 0);
      }),

    async forgetTokens(tokens) {
      let total = 0;
      for (const part of chunks([...new Set(tokens)], MAX_TOKENS)) {
        total += await run(connection, async (sql) => {
          const { rows } = await sql.query<Row & { n: number }>(
            "select public.server_push_forget_tokens(array(select pg_catalog.jsonb_array_elements_text(($1::text)::jsonb))) as n",
            [JSON.stringify(part)],
          );
          return Number(rows[0]?.n ?? 0);
        });
      }
      return total;
    },
  };
}
