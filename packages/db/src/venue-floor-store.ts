// The floor part of the store (migration 0221, POS1): tables, rates, table
// time and tabs. One short transaction per request: the caller's own role at
// the venue is read first (public.server_venue_role, no lock) and handed to
// the server's check; only when that says go are 0221's server_floor_*
// functions called, as runout_server. The rules are the server's
// (packages/domain/src/venue-floor.ts) and 0006's triggers, which still run on
// every write; these calls only carry what the server decided. Every
// parameter is cast in the SQL, because the deployed connection sends
// parameters as text. Kept in its own file so other areas' store changes
// don't touch it.

import type { Row, Sql } from "./store.ts";
import type { Run } from "./accounts-store.ts";
import { lineOf, linesByTab, type TabLineRow } from "./venue-menu-store.ts";

/** One stretch of table time as stored, times in milliseconds since 1970. */
export type FloorTableTimeRow = {
  tableTimeId: string;
  tableId: string;
  tabId: string;
  rateId: string | null;
  label: string | null;
  hourlyCents: number;
  peakHourlyCents: number | null;
  currency: string;
  timezone: string;
  peakDays: number[];
  peakStartHour: number | null;
  peakEndHour: number | null;
  startedAtMs: number;
  endedAtMs: number | null;
  source: "walk_in" | "match";
};

/** A tab with every stretch of table time on it, oldest first, and (POS3, 0222) the food and drink still on it, oldest first. */
export type FloorTabRow = {
  tabId: string;
  label: string;
  currency: string;
  startedAtMs: number;
  endedAtMs: number | null;
  tableTimes: FloorTableTimeRow[];
  lines: TabLineRow[];
};
export type FloorTableRow = { tableId: string; number: number; name: string | null; size: string; status: string; tableTimeId: string | null };
export type FloorRateRow = { rateId: string; label: string; hourlyCents: number; peakHourlyCents: number | null; currency: string; active: boolean; sortOrder: number };
export type FloorRow = { venueId: string; currency: string; timezone: string; taxRateBp: number; tables: FloorTableRow[]; rates: FloorRateRow[]; tabs: FloorTabRow[] };

export type FloorTableWrite = { number: number; name: string | null; size: string; status: string };
export type FloorRateWrite = { label: string; hourlyCents: number; peakHourlyCents: number | null; active: boolean; sortOrder: number };
/**
 * A change to a table or a rate: only the fields given change, so two changes
 * to different fields at the same moment both stay (0221 takes the others
 * from the row as its update finds it). A name or peak price of null takes it away.
 */
export type FloorTableChange = Partial<FloorTableWrite>;
export type FloorRateChange = Partial<FloorRateWrite>;

/** The calls one request may make once its role check passed. Null: the venue has no such row. */
export interface FloorCalls {
  read(): Promise<FloorRow | null>;
  tab(tabId: string): Promise<FloorTabRow | null>;
  addTable(t: FloorTableWrite): Promise<FloorTableRow>;
  changeTable(tableId: string, t: FloorTableChange): Promise<FloorTableRow | null>;
  addRate(r: FloorRateWrite): Promise<FloorRateRow>;
  changeRate(rateId: string, r: FloorRateChange): Promise<FloorRateRow | null>;
  start(tableId: string, rateId: string, label: string | null, tabId: string | null): Promise<{ tableTime: FloorTableTimeRow; tab: FloorTabRow }>;
  end(tableTimeId: string): Promise<FloorTableTimeRow | null>;
  move(tableTimeId: string, tableId: string, rateId: string | null): Promise<{ ended: FloorTableTimeRow; started: FloorTableTimeRow } | null>;
  openTab(label: string): Promise<FloorTabRow>;
  renameTab(tabId: string, label: string): Promise<FloorTabRow | null>;
}

export interface VenueFloorStore {
  /**
   * One transaction at `venueId` for `userId`: their role there (null for
   * none, or no such venue) goes to `refused`; when it answers anything, that
   * is the answer and nothing else is read. Otherwise `fn` runs with the calls.
   */
  atFloor<T, R>(venueId: string, userId: string, refused: (role: string | null) => R | undefined, fn: (calls: FloorCalls) => Promise<T>): Promise<T | R>;
}

const ROLE = "select public.server_venue_role($1::uuid, $2::uuid) as r";

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const text = (x: unknown) => (x === null || x === undefined ? null : String(x));

const one = async (sql: Sql, statement: string, params: unknown[]): Promise<unknown> => {
  const { rows } = await sql.query<Row & { r: unknown }>(statement, params);
  return json<unknown>(rows[0]?.r ?? null);
};

export function tableTimeOf(raw: unknown): FloorTableTimeRow {
  const t = raw as Record<string, unknown>;
  return {
    tableTimeId: String(t.tableTimeId),
    tableId: String(t.tableId),
    tabId: String(t.tabId),
    rateId: text(t.rateId),
    label: text(t.label),
    hourlyCents: Number(t.hourlyCents),
    peakHourlyCents: num(t.peakHourlyCents),
    currency: String(t.currency),
    timezone: String(t.timezone),
    peakDays: ((t.peakDays as unknown[] | null) ?? []).map(Number),
    peakStartHour: num(t.peakStartHour),
    peakEndHour: num(t.peakEndHour),
    startedAtMs: Number(t.startedAtMs),
    endedAtMs: num(t.endedAtMs),
    source: t.source === "match" ? "match" : "walk_in",
  };
}

/** A tab as 0221 (or 0222, with its lines) builds it; lines left out are filled in by withLines. */
export function tabRowOf(raw: unknown): FloorTabRow {
  const t = raw as Record<string, unknown>;
  return {
    tabId: String(t.tabId),
    label: String(t.label),
    currency: String(t.currency),
    startedAtMs: Number(t.startedAtMs),
    endedAtMs: num(t.endedAtMs),
    tableTimes: ((t.tableTimes as unknown[] | null) ?? []).map(tableTimeOf),
    lines: ((t.lines as unknown[] | null) ?? []).map(lineOf),
  };
}
const tabOf = tabRowOf;

function tableOf(raw: unknown): FloorTableRow {
  const t = raw as Record<string, unknown>;
  return { tableId: String(t.tableId), number: Number(t.number), name: text(t.name), size: String(t.size), status: String(t.status), tableTimeId: text(t.tableTimeId) };
}

function rateOf(raw: unknown): FloorRateRow {
  const r = raw as Record<string, unknown>;
  return {
    rateId: String(r.rateId),
    label: String(r.label),
    hourlyCents: Number(r.hourlyCents),
    peakHourlyCents: num(r.peakHourlyCents),
    currency: String(r.currency),
    active: r.active === true,
    sortOrder: Number(r.sortOrder),
  };
}

const orNull = <T>(raw: unknown, of: (x: unknown) => T): T | null => (raw === null || raw === undefined ? null : of(raw));

function callsOver(sql: Sql, venueId: string, userId: string): FloorCalls {
  const v = [venueId, userId];
  /** The tabs with their lines (0222's server_tab_lines), read in this same transaction. */
  const withLines = async (tabs: FloorTabRow[]): Promise<FloorTabRow[]> => {
    const byTab = await linesByTab(sql, venueId, userId, [...new Set(tabs.map((t) => t.tabId))]);
    return tabs.map((t) => ({ ...t, lines: byTab.get(t.tabId) ?? [] }));
  };
  const withLinesOne = async (tab: FloorTabRow | null) => (tab === null ? null : (await withLines([tab]))[0]);
  return {
    read: async () => {
      const raw = (await one(sql, "select public.server_floor_read($1::uuid, $2::uuid) as r", v)) as Record<string, unknown> | null;
      if (raw === null) return null;
      return {
        venueId: String(raw.venueId),
        currency: String(raw.currency),
        timezone: String(raw.timezone),
        taxRateBp: Number(raw.taxRateBp),
        tables: ((raw.tables as unknown[]) ?? []).map(tableOf),
        rates: ((raw.rates as unknown[]) ?? []).map(rateOf),
        tabs: await withLines(((raw.tabs as unknown[]) ?? []).map(tabOf)),
      };
    },
    tab: async (tabId) => withLinesOne(orNull(await one(sql, "select public.server_floor_tab($1::uuid, $2::uuid, $3::uuid) as r", [...v, tabId]), tabOf)),
    addTable: async (t) =>
      tableOf(
        await one(sql, "select public.server_floor_table_add($1::uuid, $2::uuid, $3::integer, $4::text, $5::text, $6::text) as r", [...v, t.number, t.name, t.size, t.status]),
      ),
    changeTable: async (tableId, t) =>
      orNull(
        await one(sql, "select public.server_floor_table_change($1::uuid, $2::uuid, $3::uuid, $4::integer, $5::text, $6::text, $7::text) as r", [
          ...v,
          tableId,
          t.number ?? null,
          // 0221: null keeps the name, '' clears it.
          t.name === undefined ? null : (t.name ?? ""),
          t.size ?? null,
          t.status ?? null,
        ]),
        tableOf,
      ),
    addRate: async (r) =>
      rateOf(
        await one(sql, "select public.server_floor_rate_add($1::uuid, $2::uuid, $3::text, $4::integer, $5::integer, $6::boolean, $7::integer) as r", [
          ...v,
          r.label,
          r.hourlyCents,
          r.peakHourlyCents,
          r.active,
          r.sortOrder,
        ]),
      ),
    changeRate: async (rateId, r) =>
      orNull(
        await one(sql, "select public.server_floor_rate_change($1::uuid, $2::uuid, $3::uuid, $4::text, $5::integer, $6::integer, $7::boolean, $8::integer) as r", [
          ...v,
          rateId,
          r.label ?? null,
          r.hourlyCents ?? null,
          // 0221: null keeps the peak price, below 0 clears it.
          r.peakHourlyCents === undefined ? null : (r.peakHourlyCents ?? -1),
          r.active ?? null,
          r.sortOrder ?? null,
        ]),
        rateOf,
      ),
    start: async (tableId, rateId, label, tabId) => {
      const raw = (await one(sql, "select public.server_floor_start($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::uuid) as r", [
        ...v,
        tableId,
        rateId,
        label,
        tabId,
      ])) as Record<string, unknown>;
      return { tableTime: tableTimeOf(raw), tab: (await withLines([tabOf(raw.tab)]))[0] };
    },
    end: async (tableTimeId) => orNull(await one(sql, "select public.server_floor_end($1::uuid, $2::uuid, $3::uuid) as r", [...v, tableTimeId]), tableTimeOf),
    move: async (tableTimeId, tableId, rateId) => {
      const raw = (await one(sql, "select public.server_floor_move($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid) as r", [...v, tableTimeId, tableId, rateId])) as Record<
        string,
        unknown
      > | null;
      return raw === null ? null : { ended: tableTimeOf(raw.ended), started: tableTimeOf(raw.started) };
    },
    // A new tab has no lines yet.
    openTab: async (label) => tabOf(await one(sql, "select public.server_floor_tab_open($1::uuid, $2::uuid, $3::text) as r", [...v, label])),
    renameTab: async (tabId, label) =>
      withLinesOne(orNull(await one(sql, "select public.server_floor_tab_rename($1::uuid, $2::uuid, $3::uuid, $4::text) as r", [...v, tabId, label]), tabOf)),
  };
}

export function venueFloorStore(run: Run): VenueFloorStore {
  return {
    atFloor: (venueId, userId, refused, fn) =>
      run(async (sql) => {
        const { rows } = await sql.query<{ r: string | null }>(ROLE, [venueId, userId]);
        const no = refused(rows[0]?.r ?? null);
        if (no !== undefined) return no;
        return fn(callsOver(sql, venueId, userId));
      }),
  };
}
