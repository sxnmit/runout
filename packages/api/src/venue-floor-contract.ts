// The floor routes' contract (POS1, /tmp/team/pos-slices.md): the reply shapes
// the server (server/venue-floor-handle.ts) sends and the phone's venue mode
// (POS2) reads. Errors use contract.ts's codes and shape. Signed in, venue
// staff only (owner, manager or staff; tables and rates: owner or manager):
//
//   GET   /api/v1/venues/:venueId/floor                          tables, rates, open tabs with their table time and totals so far
//   POST  /api/v1/venues/:venueId/tables                         { number, name?, size?, status? } (owner, manager)
//   PATCH /api/v1/venues/:venueId/tables/:tableId                any of { number, name, size, status } (owner, manager)
//   POST  /api/v1/venues/:venueId/rates                          { label, hourlyCents, peakHourlyCents?, active?, sortOrder? } (owner, manager)
//   PATCH /api/v1/venues/:venueId/rates/:rateId                  any of those (owner, manager)
//   POST  /api/v1/venues/:venueId/table-time                     { tableId, rateId, label?, tabId? } start table time
//   POST  /api/v1/venues/:venueId/table-time/:tableTimeId/end    no body: stop the clock, the tab stays open
//   POST  /api/v1/venues/:venueId/table-time/:tableTimeId/move   { tableId, rateId? } same tab, new table
//   POST  /api/v1/venues/:venueId/tabs                           { label } a walk-up tab
//   PATCH /api/v1/venues/:venueId/tabs/:tabId                    { label } rename
//   GET   /api/v1/venues/:venueId/tabs/:tabId                    one tab, open or closed, with all its table time
//
// Answers (as the tests in packages/api/tests/venue-floor-*.test.ts read them):
//   401 not-signed-in; 404 not-found with no `fields` for a venue the caller is
//   not on the staff of (or that does not exist: the same answer); 403
//   forbidden for staff on tables and rates; 400 invalid (strict bodies: an
//   unknown key, a currency, a price or a start time is refused); 404
//   not-found with `fields[0].path` naming tableId, rateId, tabId or
//   tableTimeId when the venue has no such row; 409 conflict when 0006's rules
//   say no as things stand (a busy table answers TABLE_IN_USE from
//   @runout/domain/venue-floor; every other rule answers in 0006's own words);
//   503 use-legacy without the server's database, limits secret or sign-in
//   keys. Every answer carries no-store.
//
// The request schemas below are strict: a key not listed is refused, so no
// caller can send its own price, clock, currency, venue, opener or source.
// Names are cleaned and limited by @runout/domain/venue-floor after parsing.

import { z } from "zod";
import { Uuid } from "./contract.ts";
import type { TabLine } from "./venue-menu-contract.ts";

/** The longest text any field takes before it is cleaned (the body itself is capped at 2 KB). */
const TEXT = z.string().max(2_000);
const SIZES = ["9ft", "8ft", "7ft", "bar_box"] as const;
const STATUSES = ["available", "inactive", "maintenance"] as const;
/** Postgres's integer. */
const INT_MAX = 2_147_483_647;
const cents = z.number().int().min(0).max(INT_MAX);
const atLeastOne = (x: object) => Object.keys(x).length > 0;

/** POST .../tables: a table's number (1 to 999), and optionally its name, size and status. */
export const AddTableBody = z.strictObject({
  number: z.number().int().min(1).max(999),
  name: TEXT.nullable().optional(),
  size: z.enum(SIZES).optional(),
  status: z.enum(STATUSES).optional(),
});
export type AddTableBody = z.infer<typeof AddTableBody>;

/** PATCH .../tables/:tableId: any of the four, at least one. Fields left out keep their values. */
export const ChangeTableBody = AddTableBody.partial().refine(atLeastOne, { message: "Name at least one of number, name, size and status." });
export type ChangeTableBody = z.infer<typeof ChangeTableBody>;

/** POST .../rates: a label and an hourly price in whole cents; the currency is always the venue's. */
export const AddRateBody = z.strictObject({
  label: TEXT,
  hourlyCents: cents,
  peakHourlyCents: cents.nullable().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(-INT_MAX).max(INT_MAX).optional(),
});
export type AddRateBody = z.infer<typeof AddRateBody>;

/** PATCH .../rates/:rateId: any of those, at least one. */
export const ChangeRateBody = AddRateBody.partial().refine(atLeastOne, { message: "Name at least one of label, hourlyCents, peakHourlyCents, active and sortOrder." });
export type ChangeRateBody = z.infer<typeof ChangeRateBody>;

/** POST .../table-time: a table and a rate, an optional player name, an optional open tab (a new one when left out). */
export const StartTableTimeBody = z.strictObject({
  tableId: Uuid,
  rateId: Uuid,
  label: TEXT.nullable().optional(),
  tabId: Uuid.nullable().optional(),
});
export type StartTableTimeBody = z.infer<typeof StartTableTimeBody>;

/** POST .../table-time/:tableTimeId/move: the new table, and a rate (else the one it was on). */
export const MoveTableTimeBody = z.strictObject({
  tableId: Uuid,
  rateId: Uuid.nullable().optional(),
});
export type MoveTableTimeBody = z.infer<typeof MoveTableTimeBody>;

/** POST .../tabs and PATCH .../tabs/:tabId: the tab's name. */
export const TabBody = z.strictObject({ label: TEXT.nullable() });
export type TabBody = z.infer<typeof TabBody>;

export type FloorTableSize = "9ft" | "8ft" | "7ft" | "bar_box";
export type FloorTableStatus = "available" | "inactive" | "maintenance";

export type FloorTable = {
  tableId: string;
  number: number;
  name: string | null;
  size: FloorTableSize;
  status: FloorTableStatus;
  /** The table time running on it, or null when it is free. */
  tableTimeId: string | null;
};

export type FloorRate = {
  rateId: string;
  label: string;
  hourlyCents: number;
  peakHourlyCents: number | null;
  /** Always the venue's. */
  currency: string;
  active: boolean;
  sortOrder: number;
};

/** One stretch of play on one table, with the price and peak hours copied when it started (0006). */
export type FloorTableTime = {
  tableTimeId: string;
  tableId: string;
  tabId: string;
  /** Null once the rate is deleted; the price below is kept. */
  rateId: string | null;
  label: string | null;
  hourlyCents: number;
  peakHourlyCents: number | null;
  currency: string;
  timezone: string;
  peakDays: number[];
  peakStartHour: number | null;
  peakEndHour: number | null;
  /** ISO instants from the database's clock. */
  startedAt: string;
  endedAt: string | null;
  source: "walk_in" | "match";
  /** tableTimeSoFarCents at the reply's asOf. */
  soFarCents: number;
};

export type FloorTab = {
  tabId: string;
  label: string;
  currency: string;
  startedAt: string;
  endedAt: string | null;
  /** Every stretch of table time on the tab, open and ended, oldest first. */
  tableTimes: FloorTableTime[];
  /** tabTableCents over tableTimes at the reply's asOf. */
  tableCents: number;
  /** POS3: the food and drink on the tab (not the lines taken off), oldest first. */
  lines: TabLine[];
  /** POS3: orderSubtotalCents over lines. */
  itemsCents: number;
};

/** GET /floor. */
export type FloorReply = {
  venueId: string;
  currency: string;
  timezone: string;
  taxRateBp: number;
  /** The clock the totals were read at (the server's clock, ISO). */
  asOf: string;
  /** By number. */
  tables: FloorTable[];
  /** By sortOrder, then label. Turned-off rates are listed too, with active false. */
  rates: FloorRate[];
  /** Open tabs only, oldest first. */
  tabs: FloorTab[];
};

export type FloorTableReply = { table: FloorTable };
export type FloorRateReply = { rate: FloorRate };
/** Start: the new table time and the tab it is on (a new one when no tabId was sent). */
export type StartTableTimeReply = { tableTime: FloorTableTime; tab: FloorTab; asOf: string };
export type EndTableTimeReply = { tableTime: FloorTableTime; asOf: string };
export type MoveTableTimeReply = { ended: FloorTableTime; started: FloorTableTime; asOf: string };
export type FloorTabReply = { tab: FloorTab; asOf: string };
