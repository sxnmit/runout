// The menu and orders part of the store (migration 0222, POS3): the venue's
// menu and the lines on a tab. One short transaction per request, as the
// floor's (venue-floor-store.ts): the caller's own role at the venue is read
// first (public.server_venue_role, no lock) and handed to the server's check;
// only when that says go are 0222's functions called, as runout_server. The
// rules are the server's (packages/domain/src/venue-menu.ts) and 0222's
// checks, which still run on every write. Every parameter is cast in the SQL,
// because the deployed connection sends parameters as text.

import type { Row, Sql } from "./store.ts";
import type { Run } from "./accounts-store.ts";
import { tabRowOf, type FloorTabRow } from "./venue-floor-store.ts";

export type MenuItemRow = {
  menuItemId: string;
  name: string;
  category: string | null;
  priceCents: number;
  currency: string;
  available: boolean;
  stockQuantity: number | null;
  sortOrder: number;
};

/** One line on a tab as stored, times in milliseconds since 1970. */
export type TabLineRow = {
  lineId: string;
  tabId: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  currency: string;
  addedAtMs: number;
  /** Null while it is on the tab. */
  removedAtMs: number | null;
};

export type MenuRow = { venueId: string; currency: string; items: MenuItemRow[] };

export type MenuItemWrite = { name: string; category: string | null; priceCents: number; available: boolean; stockQuantity: number | null; sortOrder: number };
/** A change to an item: only the fields given change (0222 takes the others from the row as its update finds it). A category or stock of null takes it away. */
export type MenuItemChange = Partial<MenuItemWrite>;

/** A line added, changed or taken off: the line, the item with its stock after the step, and the whole tab with its lines. */
export type TabLineStep = { line: TabLineRow; item: MenuItemRow; tab: FloorTabRow };

/** The calls one request may make once its role check passed. */
export interface MenuCalls {
  read(): Promise<MenuRow | null>;
  addItem(item: MenuItemWrite): Promise<MenuItemRow>;
  /** Null: the venue has no such item. */
  changeItem(itemId: string, item: MenuItemChange): Promise<MenuItemRow | null>;
  /** Throws 0222's refusal (a tab or item the venue doesn't have, a closed tab, a hidden item, not enough stock). */
  addLine(tabId: string, itemId: string, quantity: number): Promise<TabLineStep>;
  /** Voids a line with `reason` (already cleaned). Null: the tab has no such line. Throws 0222's refusal otherwise. */
  removeLine(tabId: string, lineId: string, reason: string): Promise<TabLineStep | null>;
  /** Sets a line's quantity. Null: the tab has no such line. Throws 0222's refusal otherwise (a closed tab, a voided line, a hidden item or not enough stock on a raise). */
  changeLine(tabId: string, lineId: string, quantity: number): Promise<TabLineStep | null>;
}

export interface VenueMenuStore {
  /**
   * One transaction at `venueId` for `userId`: their role there (null for
   * none, or no such venue) goes to `refused`; when it answers anything, that
   * is the answer and nothing else is read. Otherwise `fn` runs with the calls.
   */
  atMenu<T, R>(venueId: string, userId: string, refused: (role: string | null) => R | undefined, fn: (calls: MenuCalls) => Promise<T>): Promise<T | R>;
}

const ROLE = "select public.server_venue_role($1::uuid, $2::uuid) as r";

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const text = (x: unknown) => (x === null || x === undefined ? null : String(x));

const one = async (sql: Sql, statement: string, params: unknown[]): Promise<unknown> => {
  const { rows } = await sql.query<Row & { r: unknown }>(statement, params);
  return json<unknown>(rows[0]?.r ?? null);
};

export function itemOf(raw: unknown): MenuItemRow {
  const m = raw as Record<string, unknown>;
  return {
    menuItemId: String(m.menuItemId),
    name: String(m.name),
    category: text(m.category),
    priceCents: Number(m.priceCents),
    currency: String(m.currency),
    available: m.available === true,
    stockQuantity: num(m.stockQuantity),
    sortOrder: Number(m.sortOrder),
  };
}

export function lineOf(raw: unknown): TabLineRow {
  const l = raw as Record<string, unknown>;
  return {
    lineId: String(l.lineId),
    tabId: String(l.tabId),
    menuItemId: String(l.menuItemId),
    name: String(l.name),
    quantity: Number(l.quantity),
    unitPriceCents: Number(l.unitPriceCents),
    currency: String(l.currency),
    addedAtMs: Number(l.addedAtMs),
    removedAtMs: num(l.removedAtMs),
  };
}

/**
 * The lines still on `tabIds` at the venue, by tab, oldest first, read with
 * 0222's server_tab_lines in the caller's transaction (the floor's replies
 * use this, so 0221 itself is never replaced).
 */
export async function linesByTab(sql: Sql, venueId: string, userId: string, tabIds: readonly string[]): Promise<Map<string, TabLineRow[]>> {
  const byTab = new Map<string, TabLineRow[]>(tabIds.map((id) => [id, []]));
  if (tabIds.length === 0) return byTab;
  const raw = (await one(sql, "select public.server_tab_lines($1::uuid, $2::uuid, $3::uuid[]) as r", [venueId, userId, `{${tabIds.join(",")}}`])) as unknown[] | null;
  for (const line of (raw ?? []).map(lineOf)) byTab.get(line.tabId)?.push(line);
  return byTab;
}

const stepOf = (raw: unknown): TabLineStep => {
  const s = raw as Record<string, unknown>;
  return { line: lineOf(s.line), item: itemOf(s.item), tab: tabRowOf(s.tab) };
};

function callsOver(sql: Sql, venueId: string, userId: string): MenuCalls {
  const v = [venueId, userId];
  return {
    read: async () => {
      const raw = (await one(sql, "select public.server_menu_read($1::uuid, $2::uuid) as r", v)) as Record<string, unknown> | null;
      if (raw === null) return null;
      return { venueId: String(raw.venueId), currency: String(raw.currency), items: ((raw.items as unknown[]) ?? []).map(itemOf) };
    },
    addItem: async (m) =>
      itemOf(
        await one(sql, "select public.server_menu_item_add($1::uuid, $2::uuid, $3::text, $4::text, $5::integer, $6::boolean, $7::integer, $8::integer) as r", [
          ...v,
          m.name,
          m.category,
          m.priceCents,
          m.available,
          m.stockQuantity,
          m.sortOrder,
        ]),
      ),
    changeItem: async (itemId, m) => {
      const raw = await one(sql, "select public.server_menu_item_change($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::integer, $7::boolean, $8::integer, $9::integer) as r", [
        ...v,
        itemId,
        m.name ?? null,
        // 0222: null keeps the category, '' clears it.
        m.category === undefined ? null : (m.category ?? ""),
        m.priceCents ?? null,
        m.available ?? null,
        // 0222: null keeps the count, below 0 makes it unlimited.
        m.stockQuantity === undefined ? null : (m.stockQuantity ?? -1),
        m.sortOrder ?? null,
      ]);
      return raw === null ? null : itemOf(raw);
    },
    addLine: async (tabId, itemId, quantity) =>
      stepOf(await one(sql, "select public.server_tab_line_add($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer) as r", [...v, tabId, itemId, quantity])),
    removeLine: async (tabId, lineId, reason) => {
      const raw = await one(sql, "select public.server_tab_line_remove($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text) as r", [...v, tabId, lineId, reason]);
      return raw === null ? null : stepOf(raw);
    },
    changeLine: async (tabId, lineId, quantity) => {
      const raw = await one(sql, "select public.server_tab_line_change($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer) as r", [...v, tabId, lineId, quantity]);
      return raw === null ? null : stepOf(raw);
    },
  };
}

export function venueMenuStore(run: Run): VenueMenuStore {
  return {
    atMenu: (venueId, userId, refused, fn) =>
      run(async (sql) => {
        const { rows } = await sql.query<{ r: string | null }>(ROLE, [venueId, userId]);
        const no = refused(rows[0]?.r ?? null);
        if (no !== undefined) return no;
        return fn(callsOver(sql, venueId, userId));
      }),
  };
}
