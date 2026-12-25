// Device access (migration 0232, docs/decisions/0041-get-my-events-back.md): who owns an event,
// league or team, the devices an owner got their powers back on, and the lookup that lets a
// device key work where the thing's own key works. Every call goes through one of 0232's (or
// 0234's) server_access_* functions; the server's login may run nothing else here. Every parameter is
// cast, because the deployed connection sends them all as text (server.ts, asText).

import type { Row, Sql } from "./store.ts";

/** Runs `fn` in one guarded transaction (the store's limits; outages become StoreUnavailable). */
export type Run = <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;

export type AccessKind = "event" | "league" | "team";
export type DeviceKind = "phone" | "browser";

/** Where a request's key is used: the event id in its path, or the league id. */
export type AccessScope = { event: string } | { league: string };

export type ClaimResult = "claimed" | "already" | "taken" | "wrong-key" | "no-account";

/** One owned thing a recovery handed this device a key for; `slot` (from 1) names the key. */
export type RecoveredThing = {
  slot: number;
  kind: AccessKind;
  id: string;
  name: string;
  /** Events: lives or team (the director screen to open). */
  eventKind?: "lives" | "team";
  date?: string;
  /** Teams: the league and season they are in. */
  leagueId?: string;
  seasonId?: string;
  leagueName?: string;
};

export type RecoverResult =
  | { status: "ok"; deviceId: string; things: RecoveredThing[] }
  | { status: "nothing" | "no-account" | "invalid" }
  | { status: "too-many-devices"; max: number };

/** 0234: one device key for one thing the account owns; no other key on the device changes. */
export type GrantResult =
  | { status: "ok"; deviceId: string }
  | { status: "not-owner" | "no-account" | "invalid" }
  | { status: "too-many-devices"; max: number };

export type DeviceRow = { id: string; kind: DeviceKind; createdAt: string; lastUsedAt: string; things: number };
export type OwnedRow = { kind: AccessKind; id: string; name: string };
export type AccessList = { devices: DeviceRow[]; owned: OwnedRow[] };

export interface AccessStore {
  /** The stored hash `hash` (a device key's SHA-256) stands for in this scope, or null. */
  resolve(hash: string, scope: AccessScope): Promise<string | null>;
  claim(userId: string, kind: AccessKind, id: string, hash: string): Promise<ClaimResult>;
  /** `hashes`: one fresh key hash per thing this recovery may hand out (at most 200). */
  recover(userId: string, deviceId: string | null, kind: DeviceKind, hashes: string[]): Promise<RecoverResult>;
  /** 0234: a key (`hash`) for one owned thing on this device, replacing only that thing's key here. */
  grant(userId: string, deviceId: string | null, kind: DeviceKind, thing: AccessKind, id: string, hash: string): Promise<GrantResult>;
  list(userId: string): Promise<AccessList>;
  removeDevice(userId: string, deviceId: string): Promise<boolean>;
}

const EVENT_ID = /^[a-z0-9]{6,16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;

const one = async <T>(sql: Sql, text: string, params: unknown[]): Promise<T> => {
  const { rows } = await sql.query<Row & { r: T }>(text, params);
  return rows[0]?.r as T;
};

/** A jsonb value as an object: postgres.js parses jsonb, PGlite too; a string is parsed once. */
const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const str = (x: unknown) => (x instanceof Date ? x.toISOString() : String(x));

export function accessStore(run: Run): AccessStore {
  return {
    resolve: (hash, scope) =>
      run(async (sql) => {
        const event = "event" in scope ? scope.event : null;
        const league = "league" in scope ? scope.league : null;
        // An id that can't be one stands for nothing (and must never reach the uuid cast).
        if (event !== null && !EVENT_ID.test(event)) return null;
        if (league !== null && !UUID.test(league)) return null;
        if (!HASH.test(hash)) return null;
        const r = await one<string | null>(sql, "select public.server_access_resolve($1::text, $2::text, $3::uuid) as r", [hash, event, league?.toLowerCase() ?? null]);
        return typeof r === "string" ? r : null;
      }),
    claim: (userId, kind, id, hash) =>
      run((sql) => one<ClaimResult>(sql, "select public.server_access_claim($1::uuid, $2::text, $3::text, $4::text) as r", [userId, kind, id, hash])),
    recover: (userId, deviceId, kind, hashes) =>
      run(async (sql) =>
        json<RecoverResult>(
          await one(
            sql,
            "select public.server_access_recover($1::uuid, $2::uuid, $3::text, array(select pg_catalog.jsonb_array_elements_text($4::jsonb))) as r",
            [userId, deviceId, kind, JSON.stringify(hashes)],
          ),
        ),
      ),
    grant: (userId, deviceId, kind, thing, id, hash) =>
      run(async (sql) =>
        json<GrantResult>(
          await one(sql, "select public.server_access_grant($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text) as r", [userId, deviceId, kind, thing, id, hash]),
        ),
      ),
    list: (userId) =>
      run(async (sql) => {
        const r = json<{ devices: Record<string, unknown>[]; owned: OwnedRow[] }>(await one(sql, "select public.server_access_list($1::uuid) as r", [userId]));
        return {
          devices: r.devices.map((d) => ({ id: String(d.id), kind: d.kind as DeviceKind, createdAt: str(d.createdAt), lastUsedAt: str(d.lastUsedAt), things: Number(d.things) })),
          owned: r.owned.map((o) => ({ kind: o.kind, id: String(o.id), name: String(o.name ?? "") })),
        };
      }),
    removeDevice: (userId, deviceId) => run((sql) => one<boolean>(sql, "select public.server_access_remove_device($1::uuid, $2::uuid) as r", [userId, deviceId])),
  };
}
