import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPORT_TIMEZONE,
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
  startedAt: Date.parse("2026-12-17T20:00:00Z"),
  periodEnd: Date.parse("2027-01-17T20:00:00Z"),
  cancelAt: null,
  ...over,
});

const body = (csv: string) => csv.replace(/^\uFEFF/, "").trimEnd().split("\r\n");

test("the file: a byte order mark, the header, one CRLF row a member in the order given", () => {
  const csv = membersCsv([row({ name: "Bob Ray" }), row()]);
  assert.ok(csv.startsWith("\uFEFFName,Plan,Status,Started,Paid through,Ends\r\n"));
  assert.ok(csv.endsWith("\r\n"));
  assert.deepEqual(body(csv), [
    "Name,Plan,Status,Started,Paid through,Ends",
    "Bob Ray,Monthly regular,Active,2026-12-17,2027-01-17,",
    "Ann Lee,Monthly regular,Active,2026-12-17,2027-01-17,",
  ]);
  assert.deepEqual([...MEMBER_EXPORT_HEADER], ["Name", "Plan", "Status", "Started", "Paid through", "Ends"]);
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
  assert.equal(body(membersCsv([row({ name: 'Ann "the rocket", Lee' })]))[1], '"Ann ""the rocket"", Lee",Monthly regular,Active,2026-12-17,2027-01-17,');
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
  const [, cells] = memberExportRows([row({ status: "pending", startedAt: null, periodEnd: null, cancelAt: null })]);
  assert.deepEqual(cells.slice(3), ["", "", ""]);
  const [, cancelling] = memberExportRows([row({ status: "cancelling", cancelAt: Date.parse("2027-01-17T20:00:00Z") })]);
  assert.equal(cancelling[5], "2027-01-17");
});

test("only the six fields go in: anything else on a row never reaches the file", () => {
  const extra = { ...row(), userId: "00000000-0000-4000-8000-00000000000a", id: "m-123", email: "ann@example.com", phone: "416 555 0101", subscriptionId: "sub_x", priceCents: 2500 };
  const csv = membersCsv([extra]);
  for (const hidden of ["00000000-0000-4000-8000-00000000000a", "m-123", "ann@example.com", "416 555 0101", "sub_x", "2500"]) {
    assert.ok(!csv.includes(hidden), hidden);
  }
  assert.equal(memberExportRows([extra])[1].length, 6);
});

test("file name: the hall's name as a slug, members and the day", () => {
  const now = Date.parse("2026-12-26T15:00:00Z");
  assert.equal(membersFileName("Shy Lounge", now), "shy-lounge-members-2026-12-26.csv");
  assert.equal(membersFileName("Café Côté #2!", now), "cafe-cote-2-members-2026-12-26.csv");
  assert.equal(membersFileName("=== ", now), "hall-members-2026-12-26.csv");
  assert.equal(membersFileName("../../etc/passwd", now), "etc-passwd-members-2026-12-26.csv");
  assert.ok(membersFileName("x".repeat(200), now).length <= 60 + "-members-2026-12-26.csv".length);
});
