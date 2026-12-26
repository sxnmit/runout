// A hall's member list as a CSV file, for its owner or a manager
// (GET /api/v1/memberships/venues/:venueId/members/export). Pure: the server
// reads the same rows the member list shows, hands them here, and sends the
// text back. The file is never stored.
//
// What goes in, by design: what the web member list already shows that role,
// and nothing more: the member's display name, the plan, the status in the
// list's own words, and the dates (started, paid through, ends). What never
// goes in: email, phone, account ids, membership ids, Stripe ids, prices paid
// or anything about payments. Every cell goes through csvCell, so text a
// spreadsheet would run as a formula (=, +, -, @, tab or carriage return
// first) gets a leading apostrophe.

import { csvFile, type Cell } from "./director/results-export.ts";
import type { MembershipStatus } from "./membership.ts";

/** The status words the member list shows (web components/memberships.tsx uses these too). */
export const MEMBER_STATUS_WORDS: Record<MembershipStatus, string> = {
  pending: "Waiting for payment",
  active: "Active",
  cancelling: "Ends at the end of the paid period",
  past_due: "Payment failed, Stripe is retrying",
  cancelled: "Ended",
};

/** The name shown for a member with no display name, as on the list. */
export const UNNAMED_MEMBER = "A player";

/** The time zone the file's dates are written in (the halls are in Ontario; the venue's own zone isn't read by the memberships routes). */
export const EXPORT_TIMEZONE = "America/Toronto";

export const MEMBER_EXPORT_HEADER = ["Name", "Plan", "Status", "Started", "Paid through", "Ends"] as const;

/** One member, as the export reads it: exactly the fields that go in the file. */
export type MemberExportRow = {
  name: string | null;
  planName: string;
  status: MembershipStatus;
  startedAt: number | null;
  periodEnd: number | null;
  cancelAt: number | null;
};

/** A day as YYYY-MM-DD in the export's time zone, so a spreadsheet sorts and reads it as a date. Empty for none. */
export function exportDay(ms: number | null, timeZone: string = EXPORT_TIMEZONE): string {
  if (ms === null || !Number.isFinite(ms)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The file's rows: the header, then one row a member, in the order given (the list's: newest first). */
export function memberExportRows(members: MemberExportRow[]): Cell[][] {
  return [
    [...MEMBER_EXPORT_HEADER],
    ...members.map((m) => [
      m.name ?? UNNAMED_MEMBER,
      m.planName,
      MEMBER_STATUS_WORDS[m.status],
      exportDay(m.startedAt),
      exportDay(m.periodEnd),
      exportDay(m.cancelAt),
    ]),
  ];
}

/** The whole file (CRLF rows, a UTF-8 byte order mark so Excel reads accents). */
export const membersCsv = (members: MemberExportRow[]): string => csvFile(memberExportRows(members));

/**
 * The file's name: the hall's name as a slug, "members" and the day, like
 * shy-lounge-members-2026-12-26.csv. Accents are dropped and anything that
 * isn't a letter or digit becomes one hyphen; a name with none left is "hall".
 */
export function membersFileName(hallName: string, now: number): string {
  const slug =
    hallName
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "hall";
  return `${slug}-members-${exportDay(now)}.csv`;
}
