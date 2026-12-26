// The hall member list download, GET /api/v1/memberships/venues/:venueId/members/export,
// on PGlite over the real migrations (0244's audit included). Who may take it (owner or
// manager of that hall only), what it holds (the list's own fields, never an email, phone
// or id, nothing from another hall), the formula guard on every cell, the audit entry
// (ids and the row count, written only when a file goes out) and its limits.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore } from "@runout/db/local";
import { handleMemberships } from "../src/server/index.ts";
import { MEMBER_EXPORT_COLUMNS, exportDay } from "@runout/domain/membership-export";
import {
  baseSeed,
  fakeBilling,
  harness,
  ISSUER,
  JWKS,
  LIMITS_SECRET,
  NO_SUCH_VENUE,
  OTHER,
  SHY,
  START,
  U_ANN,
  U_BOB,
  U_MANAGER,
  U_OTHER_OWNER,
  U_OWNER,
  U_STAFF,
  WEBHOOK_SECRET,
  type Handler,
  type MembershipsDeps,
} from "./memberships-shared.ts";

const HOUR = 60 * 60 * 1000;
const BOB_NAME = '=HYPERLINK("https://evil.test","Bob")';

async function setup() {
  const pg = await freshDatabase();
  const seed = baseSeed();
  // Bob's display name is a spreadsheet formula; every account has an email and a phone in auth.
  seed.users = seed.users.map((u) => (u.id === U_BOB ? { ...u, name: BOB_NAME } : u));
  await pg.exec(membershipsSeedSql(seed));
  await pg.exec(`alter table auth.users add column if not exists email text, add column if not exists phone text`);
  await pg.exec(`update auth.users set email = 'u' || substr(id::text, 30) || '@example.com', phone = '4165550' || substr(id::text, 34)`);
  const clock = { now: START };
  const logs: Record<string, unknown>[] = [];
  const deps: MembershipsDeps = {
    store: pgliteMembershipsStore(pg),
    billing: fakeBilling(),
    webhookSecret: WEBHOOK_SECRET,
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: JWKS, secret: null },
    now: () => clock.now,
    log: (l) => logs.push(l),
  };
  return { pg, clock, logs, deps, ...harness(handleMemberships as unknown as Handler, deps, clock) };
}
type S = Awaited<ReturnType<typeof setup>>;

async function plan(s: S, name: string, venue = SHY, as = U_OWNER) {
  const r = await s.call("POST", `/venues/${venue}/plans`, { as, body: { name, priceCents: 2500, interval: "month", eventDiscountPct: 20 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.plan.id as string;
}

async function join(s: S, planId: string, user: string, sub: string, venue = SHY) {
  const j = await s.call("POST", `/venues/${venue}/plans/${planId}/join`, { as: user });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const id = j.body.data.membership.id as string;
  const w = await s.webhook("checkout.session.completed", { id: `cs_${sub}`, mode: "subscription", subscription: sub, customer: `cus_${sub}`, metadata: { membershipId: id } });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  return id;
}

/** Ann and Bob are members at Shy Lounge (Bob on a plan whose name starts with +); Ann is also a member at the other hall. */
async function members(s: S) {
  const monthly = await plan(s, "Monthly regular");
  const plus = await plan(s, "+Gold @ night");
  const other = await plan(s, "Other monthly", OTHER, U_OTHER_OWNER);
  const ann = await join(s, monthly, U_ANN, "sub_test_ann");
  s.clock.now += 60_000; // Bob joins a minute later, so he is newest
  const bob = await join(s, plus, U_BOB, "sub_test_bob");
  const annOther = await join(s, other, U_ANN, "sub_test_ann_other", OTHER);
  return { ann, bob, annOther, monthly, plus, other };
}

const audits = async (pg: PGlite) =>
  (await pg.query<{ actor: string | null; subject: string | null; action: string; detail: Record<string, unknown> }>(
    "select actor::text as actor, subject::text as subject, action, detail from public.audit_log where action = 'venue.members_exported' order by id",
  )).rows;

/** Every value the file must never hold: ids, emails, phones, Stripe ids. */
async function secrets(pg: PGlite, ids: string[]) {
  const auth = (await pg.query<{ email: string; phone: string }>("select email, phone from auth.users")).rows;
  return [...ids, ...auth.flatMap((a) => [a.email, a.phone]), "sub_test", "cus_", "cs_"];
}

test("an owner or a manager downloads the hall's members as CSV: the list's fields only, newest first", async () => {
  const s = await setup();
  const m = await members(s);
  for (const who of [U_OWNER, U_MANAGER]) {
    const r = await s.call("GET", `/venues/${SHY}/members/export`, { as: who });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body.data).sort(), ["csv", "fileName", "rows"]);
    assert.equal(r.body.data.rows, 2);
    assert.equal(r.body.data.fileName, "shy-lounge-members-2026-12-17.csv");
    const lines = (r.body.data.csv as string).replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.equal(lines[0], "Name,Plan,Status,Paid through,Ends");
    assert.equal(lines.length, 3);
    // Bob joined last, so he is first, as on the list; his name and plan are written as text, not formulas.
    assert.match(lines[1], /^"'=HYPERLINK\(""https:\/\/evil\.test"",""Bob""\)",'\+Gold @ night,Active,\d{4}-\d{2}-\d{2},$/);
    assert.match(lines[2], /^Ann Lee,Monthly regular,Active,\d{4}-\d{2}-\d{2},$/);
    for (const hidden of await secrets(s.pg, [U_ANN, U_BOB, U_OWNER, m.ann, m.bob, m.annOther, m.monthly, m.plus, m.other, SHY, OTHER])) {
      assert.ok(!JSON.stringify(r.body).includes(hidden), `the reply never holds ${hidden}`);
    }
    assert.doesNotMatch(r.body.data.csv, /Other monthly|Other Hall/, "nothing from the other hall");
  }
});

/** One CSV line's cells (RFC 4180: quoted cells may hold commas and doubled quotes). */
function cellsOf(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

test("the file holds exactly what the member list gives that role: every column is a list field, every date is one the list sent", async () => {
  const s = await setup();
  const m = await members(s);
  // Ann cancels, so the list has an end date too. Both members started on START's day, which the list never sends.
  assert.equal((await s.call("POST", `/venues/${SHY}/members/${m.ann}/cancel`, { as: U_OWNER })).status, 200);
  for (const who of [U_OWNER, U_MANAGER]) {
    const list = await s.call("GET", `/venues/${SHY}/members`, { as: who });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const listed = list.body.data.members as Record<string, unknown>[];
    assert.equal(listed.length, 2);
    const sent = new Set(listed.flatMap((r) => Object.keys(r)));
    for (const c of MEMBER_EXPORT_COLUMNS) assert.ok(sent.has(c.from), `column ${c.header} reads ${c.from}, which the member list never sends`);

    const file = await s.call("GET", `/venues/${SHY}/members/export`, { as: who });
    assert.equal(file.status, 200, JSON.stringify(file.body));
    const csv = file.body.data.csv as string;
    const lines = csv.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.deepEqual(cellsOf(lines[0]), MEMBER_EXPORT_COLUMNS.map((c) => c.header), "the header is the columns', nothing else");
    assert.equal(lines.length, listed.length + 1);
    // Rebuilt from the list's reply alone: the same members in the same order, one cell a column, and no date the list didn't send.
    const listDays = new Set(
      listed
        .flatMap((r) => [r.periodEnd, r.cancelAt])
        .filter((v) => v !== null)
        .map((v) => exportDay(v as number)),
    );
    lines.slice(1).forEach((line, i) => {
      const cells = cellsOf(line);
      assert.equal(cells.length, MEMBER_EXPORT_COLUMNS.length, `row ${i + 1} has a cell no column names: ${line}`);
      const r = listed[i];
      assert.equal(cells[1].replace(/^'/, ""), r.planName);
      assert.equal(cells[3], exportDay(r.periodEnd as number | null));
      assert.equal(cells[4], exportDay(r.cancelAt as number | null));
      for (const d of line.match(/\d{4}-\d{2}-\d{2}/g) ?? []) assert.ok(listDays.has(d), `${d} in the file is not a date the list sent`);
    });
    assert.ok(!csv.includes(exportDay(START)), "the day the members started is not in the list, so it is not in the file");
  }
});

test("the status filter is the list's: only those members; a bad one is 400 and writes nothing", async () => {
  const s = await setup();
  const m = await members(s);
  const c = await s.call("POST", `/venues/${SHY}/members/${m.ann}/cancel`, { as: U_OWNER });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const r = await s.call("GET", `/venues/${SHY}/members/export?status=cancelling`, { as: U_OWNER });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.rows, 1);
  assert.match(r.body.data.csv, /\r\nAnn Lee,Monthly regular,Ends at the end of the paid period,(\d{4}-\d{2}-\d{2}),\1\r\n$/);
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export?status=bogus`, { as: U_OWNER })).status, 400);
  assert.deepEqual((await audits(s.pg)).map((a) => a.detail.rows), [1]);
});

test("nobody else gets anything or learns anything: plain staff, a member, another hall's owner, no hall, no sign-in", async () => {
  const s = await setup();
  await members(s);
  const staff = await s.call("GET", `/venues/${SHY}/members/export`, { as: U_STAFF });
  assert.equal(staff.status, 403);
  assert.equal(staff.body.error?.message, "Only the hall's owner or a manager can download the member list.");
  assert.equal(staff.body.data, undefined);
  // Not on the staff, or no such hall: the same answer, so it tells nobody whether the hall exists or who is on it.
  const generic = [];
  for (const [who, venue] of [
    [U_ANN, SHY],
    [U_OTHER_OWNER, SHY],
    [U_OWNER, OTHER],
    [U_OWNER, NO_SUCH_VENUE],
    [U_OWNER, "not-a-uuid"],
  ]) {
    const r = await s.call("GET", `/venues/${venue}/members/export`, { as: who });
    assert.equal(r.status, 403, `${who} at ${venue}`);
    assert.equal(r.body.data, undefined);
    generic.push(r.body.error?.message);
  }
  assert.deepEqual(new Set(generic), new Set(["Only this venue's staff can do that."]));
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export`)).status, 401);
  assert.equal((await s.call("POST", `/venues/${SHY}/members/export`, { as: U_OWNER })).status, 404, "only GET");
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export/x`, { as: U_OWNER })).status, 404);
  assert.deepEqual(await audits(s.pg), [], "a refused download writes no audit entry");
});

test("each download writes one audit entry with ids and the row count only; the other hall's download is its own", async () => {
  const s = await setup();
  await members(s);
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export`, { as: U_MANAGER })).status, 200);
  assert.equal((await s.call("GET", `/venues/${OTHER}/members/export`, { as: U_OTHER_OWNER })).status, 200);
  const rows = await audits(s.pg);
  assert.deepEqual(rows, [
    { actor: U_MANAGER, subject: null, action: "venue.members_exported", detail: { venueId: SHY, rows: 2 } },
    { actor: U_OTHER_OWNER, subject: null, action: "venue.members_exported", detail: { venueId: OTHER, rows: 1 } },
  ]);
  const text = JSON.stringify(rows);
  for (const word of ["Ann", "Bob", "Monthly", "Gold", "example.com", "416555"]) assert.ok(!text.includes(word), word);
  // The request log keeps the route pattern and status, never an id or the file.
  const log = JSON.stringify(s.logs);
  assert.ok(log.includes("GET /venues/:venueId/members/export"));
  for (const hidden of [SHY, OTHER, U_MANAGER, "Ann Lee", "Name,Plan"]) assert.ok(!log.includes(hidden), hidden);
});

test("a hall with no members downloads just the header row, and the download is still audited", async () => {
  const s = await setup();
  const r = await s.call("GET", `/venues/${SHY}/members/export`, { as: U_OWNER });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.rows, 0);
  assert.equal(r.body.data.csv, "\uFEFFName,Plan,Status,Paid through,Ends\r\n");
  assert.deepEqual((await audits(s.pg)).map((a) => a.detail), [{ venueId: SHY, rows: 0 }]);
});

test("limits: 10 downloads an hour and 30 a day per account, refused ones counted; the list itself is not held back", async () => {
  const s = await setup();
  await members(s);
  for (let i = 0; i < 10; i++) assert.equal((await s.call("GET", `/venues/${SHY}/members/export`, { as: U_OWNER })).status, 200, `download ${i + 1}`);
  const over = await s.call("GET", `/venues/${SHY}/members/export`, { as: U_OWNER });
  assert.equal(over.status, 429);
  assert.match(over.body.error?.message ?? "", /Too many member list downloads from this account\. Nothing was downloaded\./);
  assert.equal((await s.call("GET", `/venues/${SHY}/members`, { as: U_OWNER })).status, 200, "the list still opens");
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export`, { as: U_MANAGER })).status, 200, "another account has its own count");
  assert.equal((await audits(s.pg)).length, 11, "the refused download wrote nothing");
  // Refused downloads count too: staff can't probe it endlessly.
  for (let i = 0; i < 10; i++) await s.call("GET", `/venues/${SHY}/members/export`, { as: U_STAFF });
  assert.equal((await s.call("GET", `/venues/${SHY}/members/export`, { as: U_STAFF })).status, 429);
  // The hour ends; the day's 30 still hold.
  const day = await setup();
  await members(day);
  for (let h = 0; h < 3; h++) {
    for (let i = 0; i < 10; i++) assert.equal((await day.call("GET", `/venues/${SHY}/members/export`, { as: U_OWNER })).status, 200, `hour ${h} download ${i + 1}`);
    day.clock.now += HOUR;
  }
  assert.equal((await day.call("GET", `/venues/${SHY}/members/export`, { as: U_OWNER })).status, 429, "31st in a day");
});
