// The floor's rules on our server (POS1, logic migration slices 6 and 7):
// who may do what on the floor, the names staff type, a venue's peak hours as
// the schedule tableTimeCents reads, and the running total of table time.
// Pure functions, no I/O. The rules match 0006_venue_sessions.sql's triggers,
// which stay as the database's backstop; tests/venue-floor.test.ts checks them.

import type { VenueRole } from "./venue-access.ts";
import { tableTimeCents, type PeakSchedule, type PeakWindow, type Weekday } from "./venue.ts";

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

/**
 * 0224's words (venue.refuse_archived, venue.keep_archived_venue) when a step
 * is tried on a venue archived because it had money records. A step that
 * races the archive gets them from the database; the server answers them as
 * 409 conflict, and the phone shows the venue as closed.
 */
export const VENUE_ARCHIVED = "This venue is archived. Nothing can be added to it or changed.";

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
  if (role === null) return { code: "not-found", message: NO_SUCH_VENUE };
  if ((action === "change-tables" || action === "change-rates") && role !== "owner" && role !== "manager") {
    return { code: "forbidden", message: MANAGERS_ONLY };
  }
  return null;
}

/**
 * What venue.tidy_label's '^\s+|\s+$' takes off both ends: the characters
 * Postgres's regex \s matches in a UTF-8 database (checked against the
 * database in packages/db/tests/venue-floor-server.test.ts): tab to carriage
 * return, space, U+0085, the typographic spaces U+2000 to U+200A except the
 * figure space U+2007, the line and paragraph separators, U+205F and the
 * ideographic space. No-break and zero-width spaces stay. A leading U+FEFF
 * (a byte order mark pasted in with the name) goes too: the database keeps
 * it, but no driver hands it back (UTF-8 decoders drop it), so a name that
 * starts with one could never be read back as typed.
 */
const TIDY = /^\ufeff?[\t\n\v\f\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]*|[\t\n\v\f\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$/g;

/** 0006's limit on a name, in characters. */
const MAX_LABEL = 60;

/** Text as venue.tidy_label leaves it: TIDY's characters off both ends (an empty result is ""). */
export const tidyLabel = (raw: string): string => raw.replace(TIDY, "");

export type LabelCheck = { ok: true; label: string | null } | { ok: false; message: string };

/**
 * A name staff typed for a tab or table time, cleaned the way venue.tidy_label
 * does (spaces, tabs and line breaks off both ends; nothing left is null) and
 * checked as 0006 checks it: at most 60 characters, counted as Postgres counts
 * them (code points, not UTF-16 units). A tab needs a name; table time doesn't.
 */
export function checkFloorLabel(label: string | null | undefined, kind: "tab" | "table-time"): LabelCheck {
  const tidy = typeof label === "string" ? tidyLabel(label) : "";
  if (tidy === "") {
    return kind === "tab" ? { ok: false, message: "Give the tab a name." } : { ok: true, label: null };
  }
  if ([...tidy].length > MAX_LABEL) return { ok: false, message: "A name can be at most 60 characters." };
  return { ok: true, label: tidy };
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
  const { peakDays, peakStartHour: start, peakEndHour: end } = peak;
  if (peakDays.length === 0 || start === null || end === null) return [];
  return [...new Set(peakDays)].map((iso): PeakWindow => {
    const startDay = (iso % 7) as Weekday;
    const endDay = (end < start ? (startDay + 1) % 7 : startDay) as Weekday;
    return { startDay, startHour: start, endDay, endHour: end };
  });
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
  const endMs = t.endedAtMs ?? asOfMs;
  if (endMs <= t.startedAtMs) return 0;
  return tableTimeCents({
    startMs: t.startedAtMs,
    endMs,
    rate: { hourlyCents: t.hourlyCents, peakHourlyCents: t.peakHourlyCents },
    tz: t.timezone,
    schedule: peakScheduleOf(t),
  });
}

/** A tab's table time so far: the sum of tableTimeSoFarCents over its table time, open and ended. */
export function tabTableCents(tableTimes: readonly TableTimeSnapshot[], asOfMs: number): number {
  return tableTimes.reduce((sum, t) => sum + tableTimeSoFarCents(t, asOfMs), 0);
}
