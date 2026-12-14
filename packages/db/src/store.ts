// The database side of the server routes: plain SQL statements, no rules.
// Written once over a small Sql interface, so the same statements run on the
// pooled Postgres connection in production (server.ts) and on PGlite in tests
// (local.ts). The rules that decide what to write are in packages/domain.

export type Row = Record<string, unknown>;

/**
 * One statement at a time, inside a transaction the store opened. Parameters
 * only, never string building. A jsonb parameter is passed as the value itself,
 * not as JSON text: both drivers serialize it once from the parameter's type.
 */
export interface Sql {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<{ rows: T[]; count: number }>;
}

/** Where the store gets a transaction from: a Postgres pool or a PGlite database. */
export interface Connection {
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}

/** An event's row as the server reads it under lock. A missing value is null, never undefined. */
export type LockedEvent = { keyHash: string | null; rev: number; lastSaveId: string | null };

/** What a save writes. `state` is the public copy, `priv` the director's. */
export type EventWrite = { state: unknown; priv: unknown; saveId: string | null };

/** The writes allowed while one event is locked. */
export interface LockedEventWriter {
  /** Makes the event at revision 1, with its key. */
  create(write: EventWrite & { keyHash: string }): Promise<void>;
  /** Stores both copies as revision `rev`, which must be the locked revision plus one. */
  update(write: EventWrite & { rev: number }): Promise<void>;
}

export interface Store {
  /**
   * Runs `fn` in one transaction with the event's row locked (null when the
   * event does not exist yet). Saves of one event are judged one after the
   * other. If two first saves of a new id collide, the loser's transaction is
   * run once more, now seeing the winner's row.
   */
  withEventLocked<T>(id: string, fn: (row: LockedEvent | null, write: LockedEventWriter) => Promise<T>): Promise<T>;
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
// a statement or lock timeout (57014, 55P03), and the driver's own network codes.
const UNAVAILABLE = /^(08|53|57P0|57014$|55P03$|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CONNECT_TIMEOUT|CONNECTION_)/;
const UNIQUE_VIOLATION = "23505";

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

/** Same limits as the public key's statements today: a stuck save becomes "unavailable", never a hung request. */
const LIMITS = ["set local statement_timeout = '3s'", "set local lock_timeout = '2s'"];

/** Locks the event's row, so saves of one event are judged one after the other. */
const LOCK = "select 1 from public.tournaments where id = $1::text for update";

/**
 * Reads the event once the lock is held. A separate statement on purpose: in
 * a single `select ... join ... for update` that waited on the lock, Postgres
 * re-reads only the locked row and keeps the joined key row from before the
 * wait, so a retry would see the new revision beside the old last_save_id
 * (the Postgres race test caught this; PGlite cannot wait on a lock). The left
 * join keeps an event row that has no key row (keyHash null), which
 * decideSave refuses rather than treating as new.
 */
const READ = `
  select k.key_hash, t.rev, k.last_save_id
    from public.tournaments t
    left join public.tournament_keys k on k.id = t.id
   where t.id = $1::text`;

function writer(sql: Sql, id: string, locked: LockedEvent | null): LockedEventWriter {
  return {
    async create({ keyHash, state, priv, saveId }) {
      if (locked) throw new Error("create on an event that exists");
      await sql.query("insert into public.tournaments (id, state, rev) values ($1::text, $2::jsonb, 1)", [id, state]);
      await sql.query("insert into public.tournament_keys (id, key_hash, private, last_save_id) values ($1::text, $2::text, $3::jsonb, $4::text)", [
        id,
        keyHash,
        priv,
        saveId,
      ]);
    },
    async update({ rev, state, priv, saveId }) {
      if (!locked || rev !== locked.rev + 1) throw new Error("update out of order");
      // The revision is checked again in SQL: even under the lock, a write never skips or repeats one.
      const t = await sql.query("update public.tournaments set state = $2::jsonb, updated_at = now(), rev = $3::int where id = $1::text and rev = $4::int", [
        id,
        state,
        rev,
        locked.rev,
      ]);
      if (t.count !== 1) throw new Error("the locked revision changed");
      const k = await sql.query("update public.tournament_keys set private = $2::jsonb, last_save_id = $3::text where id = $1::text", [id, priv, saveId]);
      if (k.count !== 1) throw new Error("the event has no key row");
    },
  };
}

export function storeOver(connection: Connection): Store {
  const attempt = <T>(id: string, fn: (row: LockedEvent | null, write: LockedEventWriter) => Promise<T>) =>
    connection.transaction(async (sql) => {
      for (const limit of LIMITS) await sql.query(limit);
      await sql.query(LOCK, [id]);
      const { rows } = await sql.query<{ key_hash: string | null; rev: number; last_save_id: string | null }>(READ, [id]);
      const locked = rows[0] ? { keyHash: rows[0].key_hash ?? null, rev: Number(rows[0].rev), lastSaveId: rows[0].last_save_id ?? null } : null;
      return fn(locked, writer(sql, id, locked));
    });

  return {
    async withEventLocked(id, fn) {
      try {
        try {
          return await attempt(id, fn);
        } catch (e) {
          // Two first saves of one id: the second insert waited for the first, then hit its key.
          if (codeOf(e) !== UNIQUE_VIOLATION) throw e;
          return await attempt(id, fn);
        }
      } catch (e) {
        const code = codeOf(e);
        if (UNAVAILABLE.test(code)) throw new StoreUnavailable(code);
        throw e;
      }
    },
  };
}
