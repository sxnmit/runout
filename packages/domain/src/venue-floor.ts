// The floor's rules on our server (POS1, logic migration slices 6 and 7):
// who may do what on the floor, the names staff type, a venue's peak hours as
// the schedule tableTimeCents reads, and the running total of table time.
// Pure functions, no I/O. The rules match 0006_venue_sessions.sql's triggers,
// which stay as the database's backstop; tests/venue-floor.test.ts checks them.
//
// TEST-FIRST STUBS (Team C Tester, POS1). Types and names are the contract the
// tests use; every function body is for the Builder. Nothing here works yet.

import type { VenueRole } from "./venue-access.ts";
import type { PeakSchedule } from "./venue.ts";

/** What a floor route does, for the role-by-action table. */
export type FloorAction =
  | "read-floor"
  | "read-tab"
  | "start-table-time"
  | "end-table-time"
  | "move-table-time"
  | "open-tab"
  | "rename-tab"
  | "change-tables"
  | "change-rates";

export const FLOOR_ACTIONS: readonly FloorAction[] = [
  "read-floor",
  "read-tab",
  "start-table-time",
  "end-table-time",
  "move-table-time",
  "open-tab",
  "rename-tab",
  "change-tables",
  "change-rates",
];

/** A busy table, in the words POS1's acceptance gives (0006's trigger words it as "Table N already has a session running"). */
export const TABLE_IN_USE = "That table is already in use.";

/** The answer for someone not on the venue's staff, or a venue that does not exist: the same, so nothing leaks. */
export const NO_SUCH_VENUE = "There is no such venue.";

/** A role that may read but not change tables or rates. */
export const MANAGERS_ONLY = "Only an owner or a manager of this venue can change its tables and rates.";

export type FloorRefusal = { code: "not-found" | "forbidden"; message: string };

/**
 * Null when `role` may do `action`; otherwise why not. No role (not on the
 * staff, or no such venue) is always not-found with NO_SUCH_VENUE. Any staff
 * role reads the floor and its tabs, starts, ends and moves table time, and
 * opens and renames tabs; only an owner or a manager changes tables and rates.
 */
export function floorRefusal(role: VenueRole | null, action: FloorAction): FloorRefusal | null {
  void role;
  void action;
  throw new Error("POS1: floorRefusal is not built yet");
}

export type LabelCheck = { ok: true; label: string | null } | { ok: false; message: string };

/**
 * A name staff typed for a tab or table time, cleaned the way venue.tidy_label
 * does (spaces, tabs and line breaks off both ends; nothing left is null) and
 * checked as 0006 checks it: at most 60 characters, counted as Postgres counts
 * them (code points, not UTF-16 units). A tab needs a name; table time doesn't.
 */
export function checkFloorLabel(label: string | null | undefined, kind: "tab" | "table-time"): LabelCheck {
  void label;
  void kind;
  throw new Error("POS1: checkFloorLabel is not built yet");
}

/** A venue's peak hours as stored (0005): ISO weekdays 1 (Monday) to 7 (Sunday), from the start hour up to the end hour. */
export type StoredPeak = { peakDays: readonly number[]; peakStartHour: number | null; peakEndHour: number | null };

/**
 * The stored peak hours as the schedule tableTimeCents reads. Each peak day
 * gives one window starting that day at the start hour; an end hour before
 * the start hour ends on the next day (Friday 20 to 2 is Friday 20:00 to
 * Saturday 02:00). No days, or no hours, is no peak at all (an empty schedule,
 * never DEFAULT_PEAK_SCHEDULE).
 */
export function peakScheduleOf(peak: StoredPeak): PeakSchedule {
  void peak;
  throw new Error("POS1: peakScheduleOf is not built yet");
}

/** Table time as the floor reads it: the price and peak hours copied when it started (0006). */
export type TableTimeSnapshot = StoredPeak & {
  startedAtMs: number;
  /** Null while it runs. */
  endedAtMs: number | null;
  hourlyCents: number;
  peakHourlyCents: number | null;
  timezone: string;
};

/**
 * What the table time costs so far, in cents: tableTimeCents from its start to
 * its end, or to `asOfMs` while it runs, on its own snapshotted schedule. A
 * clock that reads earlier than the start bills nothing rather than throwing.
 */
export function tableTimeSoFarCents(t: TableTimeSnapshot, asOfMs: number): number {
  void t;
  void asOfMs;
  throw new Error("POS1: tableTimeSoFarCents is not built yet");
}

/** A tab's table time so far: the sum of tableTimeSoFarCents over its table time, open and ended. */
export function tabTableCents(tableTimes: readonly TableTimeSnapshot[], asOfMs: number): number {
  void tableTimes;
  void asOfMs;
  throw new Error("POS1: tabTableCents is not built yet");
}
