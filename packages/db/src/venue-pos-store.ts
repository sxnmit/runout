// The checkout part of the store (migration 0223, POS4): the cash checkout,
// a $0 tab's close, payments by key and receipts. One short transaction per
// request, as the floor's and the menu's: the caller's own role at the venue
// is read first (public.server_venue_role, no lock) and handed to the
// server's check; only when that says go are 0223's functions called, as
// runout_server. A checkout runs server_checkout_begin (the tab locked, its
// clock stopped), the server's totals, then server_checkout_cash or
// server_checkout_close_empty, all in that one transaction, so nothing goes
// on or comes off the tab in between. The rules are the server's
// (packages/domain/src/venue-pos.ts) and 0223's checks, which run again on
// every write. Every parameter is cast in the SQL, because the deployed
// connection sends parameters as text.

import type { Row, Sql } from "./store.ts";
import type { Run } from "./accounts-store.ts";
import { tableTimeOf, tabRowOf, type FloorTableTimeRow, type FloorTabRow } from "./venue-floor-store.ts";
import { lineOf, type TabLineRow } from "./venue-menu-store.ts";

/** A tab as checkout reads it (server_checkout_begin): the floor's tab with its lines, the venue's tax rate, currency and time zone, and its payment if paid. */
export type PosTabRow = FloorTabRow & { taxRateBp: number; venueCurrency: string; timezone: string; paymentId: string | null };

/** What the venue did under a key: a payment, or a $0 tab closed with no payment. */
export type PosKeyRow =
  | { kind: "payment"; paymentId: string; tabId: string; method: string; status: string; tipCents: number; totalCents: number; tenderedCents: number | null }
  | { kind: "empty-close"; tabId: string; tabLabel: string; closedAt: string };

/** A payment as 0223 wrote it, with its tab's table time and lines; amounts by ledger kind. Times in milliseconds since 1970. */
export type PaymentRow = {
  paymentId: string;
  venueId: string;
  venueName: string;
  timezone: string;
  tabId: string;
  tabLabel: string;
  method: string;
  status: string;
  currency: string;
  taxRateBp: number;
  tableCents: number;
  itemsCents: number;
  taxCents: number;
  tipCents: number;
  roundingCents: number;
  totalCents: number;
  tenderedCents: number | null;
  changeCents: number | null;
  paidAtMs: number;
  businessDay: string;
  tableTimes: FloorTableTimeRow[];
  lines: TabLineRow[];
};

/** A $0 tab closed with no payment; closedAt is ISO text from the database's clock. */
export type EmptyCloseRow = { tabId: string; tabLabel: string; closedAt: string };

/** The amounts of a cash checkout, as the server worked them out. */
export type CashAmounts = {
  tipCents: number;
  tableCents: number;
  itemsCents: number;
  taxCents: number;
  roundingCents: number;
  totalCents: number;
  tenderedCents: number;
};

/** The calls one request may make once its role check passed. */
export interface PosCalls {
  /** What this venue did under `key`, or null. */
  byKey(key: string): Promise<PosKeyRow | null>;
  /** Locks the tab and stops its clock. Throws 0223's P0002 for a tab the venue doesn't have. */
  begin(tabId: string): Promise<PosTabRow>;
  /** The payment, its ledger rows and the tab's close. Throws 0223's refusal (paid, closed, a used key, amounts that don't add up). */
  cash(tabId: string, key: string, amounts: CashAmounts): Promise<PaymentRow>;
  /** Closes a $0 tab with no payment. Throws 0223's refusal. */
  closeEmpty(tabId: string, key: string): Promise<EmptyCloseRow>;
  /** Null: the venue has no such payment. */
  receipt(paymentId: string): Promise<PaymentRow | null>;
}

export interface VenuePosStore {
  /**
   * One transaction at `venueId` for `userId`: their role there (null for
   * none, or no such venue) goes to `refused`; when it answers anything, that
   * is the answer and nothing else is read. Otherwise `fn` runs with the
   * calls, and what it returns is committed (a stale total keeps the stopped
   * clock); what it throws rolls everything back.
   */
  atPos<T, R>(venueId: string, userId: string, refused: (role: string | null) => R | undefined, fn: (calls: PosCalls) => Promise<T>): Promise<T | R>;
}

const ROLE = "select public.server_venue_role($1::uuid, $2::uuid) as r";

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));

const one = async (sql: Sql, statement: string, params: unknown[]): Promise<unknown> => {
  const { rows } = await sql.query<Row & { r: unknown }>(statement, params);
  return json<unknown>(rows[0]?.r ?? null);
};

function paymentOf(raw: unknown): PaymentRow {
  const p = raw as Record<string, unknown>;
  return {
    paymentId: String(p.paymentId),
    venueId: String(p.venueId),
    venueName: String(p.venueName),
    timezone: String(p.timezone),
    tabId: String(p.tabId),
    tabLabel: String(p.tabLabel),
    method: String(p.method),
    status: String(p.status),
    currency: String(p.currency),
    taxRateBp: Number(p.taxRateBp),
    tableCents: Number(p.tableCents),
    itemsCents: Number(p.itemsCents),
    taxCents: Number(p.taxCents),
    tipCents: Number(p.tipCents),
    roundingCents: Number(p.roundingCents),
    totalCents: Number(p.totalCents),
    tenderedCents: num(p.tenderedCents),
    changeCents: num(p.changeCents),
    paidAtMs: Number(p.paidAtMs),
    businessDay: String(p.businessDay),
    tableTimes: ((p.tableTimes as unknown[] | null) ?? []).map(tableTimeOf),
    lines: ((p.lines as unknown[] | null) ?? []).map(lineOf),
  };
}

function keyOf(raw: unknown): PosKeyRow | null {
  if (raw === null) return null;
  const k = raw as Record<string, unknown>;
  if (k.paymentId === null || k.paymentId === undefined) {
    return { kind: "empty-close", tabId: String(k.tabId), tabLabel: String(k.tabLabel), closedAt: String(k.closedAt) };
  }
  return {
    kind: "payment",
    paymentId: String(k.paymentId),
    tabId: String(k.tabId),
    method: String(k.method),
    status: String(k.status),
    tipCents: Number(k.tipCents),
    totalCents: Number(k.totalCents),
    tenderedCents: num(k.tenderedCents),
  };
}

function tabOf(raw: unknown): PosTabRow {
  const t = raw as Record<string, unknown>;
  return {
    ...tabRowOf(t),
    taxRateBp: Number(t.taxRateBp),
    venueCurrency: String(t.venueCurrency),
    timezone: String(t.timezone),
    paymentId: t.paymentId === null || t.paymentId === undefined ? null : String(t.paymentId),
  };
}

const closeOf = (raw: unknown): EmptyCloseRow => {
  const c = raw as Record<string, unknown>;
  return { tabId: String(c.tabId), tabLabel: String(c.tabLabel), closedAt: String(c.closedAt) };
};

function callsOver(sql: Sql, venueId: string, userId: string): PosCalls {
  const v = [venueId, userId];
  return {
    byKey: async (key) => keyOf(await one(sql, "select public.server_payment_by_key($1::uuid, $2::uuid, $3::text) as r", [...v, key])),
    begin: async (tabId) => tabOf(await one(sql, "select public.server_checkout_begin($1::uuid, $2::uuid, $3::uuid) as r", [...v, tabId])),
    cash: async (tabId, key, a) =>
      paymentOf(
        await one(
          sql,
          "select public.server_checkout_cash($1::uuid, $2::uuid, $3::uuid, $4::text, $5::integer, $6::integer, $7::integer, $8::integer, $9::integer, $10::integer, $11::integer) as r",
          [...v, tabId, key, a.tipCents, a.tableCents, a.itemsCents, a.taxCents, a.roundingCents, a.totalCents, a.tenderedCents],
        ),
      ),
    closeEmpty: async (tabId, key) => closeOf(await one(sql, "select public.server_checkout_close_empty($1::uuid, $2::uuid, $3::uuid, $4::text) as r", [...v, tabId, key])),
    receipt: async (paymentId) => {
      const raw = await one(sql, "select public.server_payment_receipt($1::uuid, $2::uuid, $3::uuid) as r", [...v, paymentId]);
      return raw === null ? null : paymentOf(raw);
    },
  };
}

export function venuePosStore(run: Run): VenuePosStore {
  return {
    atPos: (venueId, userId, refused, fn) =>
      run(async (sql) => {
        const { rows } = await sql.query<{ r: string | null }>(ROLE, [venueId, userId]);
        const no = refused(rows[0]?.r ?? null);
        if (no !== undefined) return no;
        return fn(callsOver(sql, venueId, userId));
      }),
  };
}
