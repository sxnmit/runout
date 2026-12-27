// The accounts part of the store (migration 0100): one short transaction per
// call, each through one of 0100's server_* functions as runout_server. The
// rules are the server's (packages/domain/src/accounts.ts); these calls only
// read and write what it decided, and the functions repeat the role checks as
// a bug guard. Kept in its own file so other areas' store changes don't touch it.
// A jsonb parameter is an object, never a bare array (postgres.js would send an
// array as a Postgres array), as the rest of the store does.

import type { Row, Sql } from "./store.ts";

/** Runs `fn` in one guarded transaction (the store's limits; outages become StoreUnavailable). */
export type Run = <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;

export type AccountConsentRow = { kind: string; version: string; granted: boolean; at: string };
export type LinkedPlayerRow = { playerId: string; name: string; linkedAt: string };

/** An account as the server reads it. */
export type AccountRow = {
  userId: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
  roles: string[];
  players: LinkedPlayerRow[];
  consents: AccountConsentRow[];
  /** How many admins Runout has (for the last-admin rules). */
  admins: number;
};

export type LinkResult =
  | { status: "linked" | "already"; playerId: string; name: string }
  | { status: "taken" | "not-found" | "no-account" };

/** A player's claim with a director's code (0239): the code's sha256 found a live code, or not. */
export type PlayerClaimResult =
  | { status: "linked" | "already"; playerId: string; name: string }
  | { status: "taken" | "not-found" | "no-account" };

export type AuditEntryRow = { id: number; at: string; actor: string | null; subject: string | null; action: string; detail: unknown };

/** An audit entry with the display names of who acted and who it was done to, read now (null once that account is gone). 0229. */
export type AuditPageEntryRow = AuditEntryRow & { actorName: string | null; subjectName: string | null };
/** One page of the audit log (0229): the entries, and every action the log holds, for a filter. */
export type AuditPageRow = { entries: AuditPageEntryRow[]; actions: string[] };
export type AuditFilter = { action: string | null; account: string | null };

/** An account an admin found (0229): never its email or any contact detail. */
export type FoundAccountRow = { userId: string; displayName: string; createdAt: string; roles: string[]; matchedBy: "email" | "name" };

/** The sign-in email and a change waiting for its confirm link (0233), as Supabase Auth holds them. */
export type SignInEmailRow = { email: string; pending: string | null; sentAt: string | null };
/** 0233's server_account_email_begin: ok means audited, and the request may go to Supabase now. */
export type EmailBegin = { status: "ok" } | { status: "too-soon"; retryAfter: number } | { status: "no-account" | "no-user" };

export interface AccountStore {
  get(userId: string): Promise<AccountRow | null>;
  /** True when made, false when it already existed, "no-user" when Supabase Auth has no such user. */
  create(userId: string, displayName: string, consents: { kind: string; version: string; granted: boolean }[]): Promise<boolean | "no-user">;
  update(userId: string, displayName: string): Promise<boolean>;
  consent(userId: string, kind: string, version: string, granted: boolean): Promise<boolean>;
  linkPlayer(userId: string, eventId: string, code: string): Promise<LinkResult>;
  unlinkPlayer(userId: string, playerId: string): Promise<boolean>;
  /** Links the player record whose live claim code hashes to `hash` (0239); the code goes once used. */
  claimPlayer(userId: string, hash: string): Promise<PlayerClaimResult>;
  /** An admin removes one account's link to one player record, however it was made (0239). */
  adminUnlinkPlayer(actor: string, userId: string, playerId: string): Promise<"removed" | "not-linked" | "not-admin">;
  /** The export document, or null when Runout holds nothing about this user. */
  exportData(userId: string): Promise<Record<string, unknown> | null>;
  /** "last-owner" (0246): the user is a venue account's only owner; nothing changed. */
  delete(userId: string): Promise<"deleted" | "queued" | "last-admin" | "last-owner">;
  /** The venue accounts the user is the only owner of (0246), by name: what the delete waits on. */
  deletionCheck(userId: string): Promise<{ halls: { venueId: string; name: string; removable: boolean }[] }>;
  setRole(actor: string, target: string, role: string, grant: boolean): Promise<"changed" | "unchanged" | "no-account" | "last-admin">;
  readAudit(actor: string, limit: number, before: number | null): Promise<AuditEntryRow[]>;
  /** Accounts whose sign-in email is exactly `query`, or whose display name holds it (admins only, 0229). */
  findAccounts(actor: string, query: string): Promise<FoundAccountRow[]>;
  /** One page of the audit log, filtered by action and by account, with names (admins only, 0229). */
  auditPage(actor: string, limit: number, before: number | null, filter: AuditFilter): Promise<AuditPageRow>;
  purgeAudit(actor: string | null, before: Date): Promise<number>;
  /** The sign-in email (0233), or null when Supabase Auth has no such user. */
  signInEmail(userId: string): Promise<SignInEmailRow | null>;
  /** Before an email change request goes to Supabase: one at a time, spaced, audited (ids only). */
  beginEmailChange(userId: string, spacingSeconds: number): Promise<EmailBegin>;
  /** Takes back a waiting email change; not-allowed when this database won't let it touch auth.users. */
  cancelEmailChange(userId: string): Promise<"cancelled" | "not-allowed" | "no-account" | "no-user">;
}

const FOREIGN_KEY = "23503";
const codeOf = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

const str = (x: unknown) => (x instanceof Date ? x.toISOString() : String(x));

const one = async <T>(sql: Sql, text: string, params: unknown[]): Promise<T> => {
  const { rows } = await sql.query<Row & { r: T }>(text, params);
  return rows[0]?.r as T;
};

/** A jsonb value as an object: postgres.js parses jsonb, PGlite too; a string is parsed once. */
const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;

function accountOf(raw: unknown): AccountRow | null {
  const a = json<Record<string, unknown> | null>(raw);
  if (!a) return null;
  return {
    userId: String(a.userId),
    displayName: String(a.displayName),
    createdAt: str(a.createdAt),
    updatedAt: str(a.updatedAt),
    roles: (a.roles as unknown[]).map(String),
    players: (a.players as Record<string, unknown>[]).map((p) => ({ playerId: String(p.playerId), name: String(p.name), linkedAt: str(p.linkedAt) })),
    consents: (a.consents as Record<string, unknown>[]).map((c) => ({ kind: String(c.kind), version: String(c.version), granted: c.granted === true, at: str(c.at) })),
    admins: Number(a.admins),
  };
}

export function accountStore(run: Run): AccountStore {
  return {
    get: (userId) => run(async (sql) => accountOf(await one(sql, "select public.server_account_get($1::uuid) as r", [userId]))),
    async create(userId, displayName, consents) {
      try {
        return await run((sql) => one<boolean>(sql, "select public.server_account_create($1::uuid, $2::text, $3::jsonb -> 'consents') as r", [userId, displayName, { consents }]));
      } catch (e) {
        if (codeOf(e) === FOREIGN_KEY) return "no-user";
        throw e;
      }
    },
    update: (userId, displayName) => run((sql) => one<boolean>(sql, "select public.server_account_update($1::uuid, $2::text) as r", [userId, displayName])),
    consent: (userId, kind, version, granted) =>
      run((sql) => one<boolean>(sql, "select public.server_account_consent($1::uuid, $2::text, $3::text, $4::boolean) as r", [userId, kind, version, granted])),
    linkPlayer: (userId, eventId, code) =>
      run(async (sql) => json<LinkResult>(await one(sql, "select public.server_account_link_player($1::uuid, $2::text, $3::text) as r", [userId, eventId, code]))),
    unlinkPlayer: (userId, playerId) => run((sql) => one<boolean>(sql, "select public.server_account_unlink_player($1::uuid, $2::uuid) as r", [userId, playerId])),
    claimPlayer: (userId, hash) =>
      run(async (sql) => json<PlayerClaimResult>(await one(sql, "select public.server_account_claim($1::uuid, $2::text) as r", [userId, hash]))),
    adminUnlinkPlayer: (actor, userId, playerId) =>
      run((sql) =>
        one<"removed" | "not-linked" | "not-admin">(sql, "select public.server_admin_unlink_player($1::uuid, $2::uuid, $3::uuid) as r", [actor, userId, playerId]),
      ),
    exportData: (userId) =>
      run(async (sql) => json<Record<string, unknown> | null>(await one(sql, "select public.server_account_export($1::uuid) as r", [userId]))),
    delete: (userId) => run((sql) => one<"deleted" | "queued" | "last-admin" | "last-owner">(sql, "select public.server_account_delete($1::uuid) as r", [userId])),
    deletionCheck: (userId) =>
      run(async (sql) => {
        const r = json<{ halls: Record<string, unknown>[] }>(await one(sql, "select public.server_account_deletion_check($1::uuid) as r", [userId]));
        return { halls: r.halls.map((h) => ({ venueId: String(h.venueId), name: String(h.name), removable: h.removable === true })) };
      }),
    setRole: (actor, target, role, grant) =>
      run(async (sql) => {
        const r = json<{ status: "changed" | "unchanged" | "no-account" | "last-admin" }>(
          await one(sql, "select public.server_account_set_role($1::uuid, $2::uuid, $3::text, $4::boolean) as r", [actor, target, role, grant]),
        );
        return r.status;
      }),
    readAudit: (actor, limit, before) =>
      run(async (sql) => {
        const rows = json<Record<string, unknown>[]>(await one(sql, "select public.server_audit_read($1::uuid, $2::integer, $3::bigint) as r", [actor, limit, before]));
        return rows.map((e) => ({
          id: Number(e.id),
          at: str(e.at),
          actor: (e.actor as string | null) ?? null,
          subject: (e.subject as string | null) ?? null,
          action: String(e.action),
          detail: e.detail ?? {},
        }));
      }),
    findAccounts: (actor, query) =>
      run(async (sql) => {
        const rows = json<Record<string, unknown>[]>(await one(sql, "select public.server_admin_find_accounts($1::uuid, $2::text) as r", [actor, query]));
        return rows.map((a) => ({
          userId: String(a.userId),
          displayName: String(a.displayName),
          createdAt: str(a.createdAt),
          roles: (a.roles as unknown[]).map(String),
          matchedBy: a.matchedBy === "email" ? "email" : "name",
        }));
      }),
    auditPage: (actor, limit, before, filter) =>
      run(async (sql) => {
        const page = json<{ entries: Record<string, unknown>[]; actions: unknown[] }>(
          await one(sql, "select public.server_admin_audit_page($1::uuid, $2::integer, $3::bigint, $4::text, $5::uuid) as r", [actor, limit, before, filter.action, filter.account]),
        );
        return {
          entries: page.entries.map((e) => ({
            id: Number(e.id),
            at: str(e.at),
            actor: (e.actor as string | null) ?? null,
            subject: (e.subject as string | null) ?? null,
            action: String(e.action),
            detail: e.detail ?? {},
            actorName: (e.actorName as string | null) ?? null,
            subjectName: (e.subjectName as string | null) ?? null,
          })),
          actions: page.actions.map(String),
        };
      }),
    purgeAudit: (actor, before) => run((sql) => one<number>(sql, "select public.server_audit_purge($1::uuid, $2::timestamptz) as r", [actor, before.toISOString()])),
    signInEmail: (userId) =>
      run(async (sql) => {
        const r = json<Record<string, unknown> | null>(await one(sql, "select public.server_account_email_get($1::uuid) as r", [userId]));
        if (!r) return null;
        return {
          email: typeof r.email === "string" ? r.email : "",
          pending: typeof r.pending === "string" && r.pending ? r.pending : null,
          sentAt: r.sentAt === null || r.sentAt === undefined ? null : str(r.sentAt),
        };
      }),
    beginEmailChange: (userId, spacingSeconds) =>
      run(async (sql) => json<EmailBegin>(await one(sql, "select public.server_account_email_begin($1::uuid, $2::integer) as r", [userId, spacingSeconds]))),
    cancelEmailChange: (userId) =>
      run((sql) => one<"cancelled" | "not-allowed" | "no-account" | "no-user">(sql, "select public.server_account_email_cancel($1::uuid) as r", [userId])),
  };
}
