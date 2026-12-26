import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPORT_TIMEZONE,
  MEMBER_EXPORT_COLUMNS,
  MEMBER_EXPORT_HEADER,
  MEMBER_STATUS_WORDS,
  UNNAMED_MEMBER,
  exportDay,
  memberExportRows,
  membersCsv,
  membersFileName,
  type MemberExportRow,
} from "../src/membership-export.ts";
import { MEMBERSHIP_STATUSES } from "../src/membership.ts";

const row = (over: Partial<MemberExportRow> = {}): MemberExportRow => ({
  name: "Ann Lee",
  planName: "Monthly regular",
  status: "active",
  periodEnd: Date.parse("2027-01-17T20:00:00Z"),
  cancelAt: null,
  ...over,
});

const body = (csv: string) => csv.replace(/^\uFEFF/, "").trimEnd().split("\r\n");

test("the file: a byte order mark, the header, one CRLF row a member in the order given", () => {
  const csv = membersCsv([row({ name: "Bob Ray" }), row()]);
  assert.ok(csv.startsWith("\uFEFFName,Plan,Status,Paid through,Ends\r\n"));
  assert.ok(csv.endsWith("\r\n"));
  assert.deepEqual(body(csv), [
    "Name,Plan,Status,Paid through,Ends",
    "Bob Ray,Monthly regular,Active,2027-01-17,",
    "Ann Lee,Monthly regular,Active,2027-01-17,",
  ]);
  assert.deepEqual([...MEMBER_EXPORT_HEADER], ["Name", "Plan", "Status", "Paid through", "Ends"]);
});

test("every cell that a spreadsheet would run as a formula gets a leading apostrophe, in the name and the plan", () => {
  for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
    const [, cells] = memberExportRows([row({ name: `${start}1+1`, planName: `${start}cmd|' /C calc'!A0` })]);
    const csv = membersCsv([row({ name: `${start}1+1`, planName: `${start}cmd|' /C calc'!A0` })]);
    const line = body(csv)[1] ?? "";
    assert.equal(cells[0], `${start}1+1`, "the rows keep the text; the guard is in the file");
    assert.ok(line.startsWith(`'${start}`) || line.startsWith(`"'${start}`), `${JSON.stringify(start)} name: ${JSON.stringify(line)}`);
    assert.ok(line.includes(`,'${start}cmd`) || line.includes(`,"'${start}cmd`), `${JSON.stringify(start)} plan: ${JSON.stringify(line)}`);
  }
  // A formula start later in the text is fine; commas, quotes and line breaks are quoted (RFC 4180).
  assert.equal(body(membersCsv([row({ name: 'Ann "the rocket", Lee' })]))[1], '"Ann ""the rocket"", Lee",Monthly regular,Active,2027-01-17,');
  assert.equal(body(membersCsv([row({ name: "A=B" })]))[1].split(",")[0], "A=B");
});

test("names: a member with no display name is shown as on the list", () => {
  assert.equal(memberExportRows([row({ name: null })])[1][0], UNNAMED_MEMBER);
  assert.equal(UNNAMED_MEMBER, "A player");
});

test("status words are the list's for every status", () => {
  for (const s of MEMBERSHIP_STATUSES) assert.equal(memberExportRows([row({ status: s })])[1][2], MEMBER_STATUS_WORDS[s]);
  assert.deepEqual(Object.keys(MEMBER_STATUS_WORDS).sort(), [...MEMBERSHIP_STATUSES].sort());
});

test("dates are days in Toronto time, empty when there is none", () => {
  assert.equal(EXPORT_TIMEZONE, "America/Toronto");
  // 03:00 UTC on Dec 27 is still Dec 26 in Toronto.
  assert.equal(exportDay(Date.parse("2026-12-27T03:00:00Z")), "2026-12-26");
  assert.equal(exportDay(Date.parse("2026-07-01T04:30:00Z")), "2026-07-01");
  assert.equal(exportDay(null), "");
  assert.equal(exportDay(Number.NaN), "");
  const [, cells] = memberExportRows([row({ status: "pending", periodEnd: null, cancelAt: null })]);
  assert.deepEqual(cells.slice(3), ["", ""]);
  const [, cancelling] = memberExportRows([row({ status: "cancelling", cancelAt: Date.parse("2027-01-17T20:00:00Z") })]);
  assert.equal(cancelling[4], "2027-01-17");
});

test("only the five list fields go in: anything else on a row never reaches the file", () => {
  // startedAt is on the stored membership but not in the member list's reply, so it must never reach the file.
  const started = Date.parse("2026-11-02T20:00:00Z");
  const extra = { ...row(), startedAt: started, userId: "00000000-0000-4000-8000-00000000000a", id: "m-123", email: "ann@example.com", phone: "416 555 0101", subscriptionId: "sub_x", priceCents: 2500 };
  const csv = membersCsv([extra]);
  for (const hidden of ["00000000-0000-4000-8000-00000000000a", "m-123", "ann@example.com", "416 555 0101", "sub_x", "2500", "2026-11-02"]) {
    assert.ok(!csv.includes(hidden), hidden);
  }
  assert.doesNotMatch(csv, /Started/i);
  assert.equal(memberExportRows([extra])[1].length, 5);
});

test("columns: each names the list field it is written from, and the header is theirs in order", () => {
  assert.deepEqual(
    MEMBER_EXPORT_COLUMNS.map((c) => c.from),
    ["name", "planName", "status", "periodEnd", "cancelAt"],
  );
  assert.deepEqual([...MEMBER_EXPORT_HEADER], MEMBER_EXPORT_COLUMNS.map((c) => c.header));
  // A row holding only the columns' fields fills every cell (no column reads a field the row doesn't have).
  const only = Object.fromEntries(MEMBER_EXPORT_COLUMNS.map((c) => [c.from, row()[c.from]])) as MemberExportRow;
  assert.deepEqual(memberExportRows([only])[1], ["Ann Lee", "Monthly regular", "Active", "2027-01-17", ""]);
});

test("file name: the hall's name as a slug, members and the day", () => {
  const now = Date.parse("2026-12-26T15:00:00Z");
  assert.equal(membersFileName("Shy Lounge", now), "shy-lounge-members-2026-12-26.csv");
  assert.equal(membersFileName("Café Côté #2!", now), "cafe-cote-2-members-2026-12-26.csv");
  assert.equal(membersFileName("=== ", now), "hall-members-2026-12-26.csv");
  assert.equal(membersFileName("../../etc/passwd", now), "etc-passwd-members-2026-12-26.csv");
  assert.ok(membersFileName("x".repeat(200), now).length <= 60 + "-members-2026-12-26.csv".length);
});
