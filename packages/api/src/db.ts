// What an action needs from the database: call one of Runout's functions, or
// read one event's public copy. Callers pass their own client, so the web app
// can hand in Supabase, a test can hand in a local PGlite database, and the
// MCP server whatever it connects with. Nothing here creates a client.

/** The database functions an action may call, as named in packages/db/supabase/migrations. */
export type DbFunction =
  | "save_tournament"
  | "load_event"
  | "signup_info"
  | "register_player"
  | "sign_up"
  | "my_signup"
  | "cancel_signup"
  | "set_signup"
  | "load_registrations"
  | "set_registration_status"
  | "team_signup_info"
  | "register_team"
  | "set_team_signup"
  | "load_team_requests"
  | "set_team_request_status"
  | "edit_team_request"
  | "delete_event"
  | "event_deleted";

/** The shape Supabase answers in. `code` is Postgres's or PostgREST's error code. */
export type DbReply = { data: unknown; error: { message: string; code?: string } | null };

export interface Db {
  /** Calls a database function with named arguments (`p_id`, `p_key`, ...). */
  rpc(fn: DbFunction, args: Record<string, unknown>): PromiseLike<DbReply>;
  /** Reads `state` and `rev` of one row of public.tournaments. `data` is null when there is no such row. */
  publicEvent(id: string): PromiseLike<DbReply>;
}

/** Why an action did not go through. */
export type Reason =
  /** The input is not valid. Nothing was sent. */
  | "invalid"
  /** The director key is wrong for this event. */
  | "not-allowed"
  /** No such event, or no such registration. */
  | "not-found"
  /** Someone else saved the event first. Nothing was changed. */
  | "stale"
  /** A rule refused the change. The message says which. */
  | "refused"
  /** The event was deleted. Nothing can change it, and it cannot be made again under that id. */
  | "deleted"
  /** The database has not had the script this action needs. */
  | "not-set-up"
  /** The database could not be reached. */
  | "unreachable";

export type Result<T> = { ok: true; value: T } | { ok: false; reason: Reason; error: string };
export type Failure = Extract<Result<never>, { ok: false }>;

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (reason: Reason, error: string): Failure => ({ ok: false, reason, error });

export const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
export const WRONG_KEY = "That is not the director key for this event.";
export const DELETED = "This event was deleted. It no longer exists.";

// "No function with these arguments": PostgREST's code, and Postgres's own.
const NO_SUCH_FUNCTION = new Set(["PGRST202", "42883"]);

/** `s` as a sentence: a capital first letter and a full stop at the end. */
export const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

/** Calls `fn` and turns any refusal into a plain-language failure. */
export async function call(db: Db, fn: DbFunction, args: Record<string, unknown>): Promise<Result<unknown>> {
  let reply: DbReply;
  try {
    reply = await db.rpc(fn, args);
  } catch {
    return fail("unreachable", UNREACHABLE);
  }
  return reply.error ? refusal(reply.error) : ok(reply.data);
}

export function refusal(error: { message: string; code?: string }): Failure {
  // Supabase reports a request that never reached the database as an error with no code.
  if (!error.code) return fail("unreachable", UNREACHABLE);
  if (NO_SUCH_FUNCTION.has(error.code)) return fail("not-set-up", "The database is missing a script this needs. Run the migrations in packages/db.");
  if (error.message === "wrong key") return fail("not-allowed", WRONG_KEY);
  // 0010_event_lifecycle.sql: a save, or a sign-up, for an event that was deleted.
  if (error.message === "this event was deleted") return fail("deleted", DELETED);
  return fail("refused", sentence(error.message));
}
