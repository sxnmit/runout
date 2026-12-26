// 0243: a director's event at a hall (decision 0050). The rules the database
// keeps by itself, called the way the server calls them (as runout_server):
// who may put an event at a hall, the waiting requests, the 50-a-hall cap, the
// day after a refusal, what each step writes to the audit log (ids only), and
// that nobody, the server's role included, changes event_venues any other way.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore } from "../src/local.ts";

const OWNER = "0c000000-0000-4000-8000-0000000000a1";
const MANAGER = "0c000000-0000-4000-8000-0000000000a2";
const STAFF = "0c000000-0000-4000-8000-0000000000a3";
const ANN = "0c000000-0000-4000-8000-0000000000b1";
const OTHER_OWNER = "0c000000-0000-4000-8000-0000000000b2";
const SHY = "0c000000-0000-4000-8000-0000000000c1";
const CORNER = "0c000000-0000-4000-8000-0000000000c2";
const T0 = Date.UTC(2027, 0, 31, 12);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** When the lists are read: after every step in these tests, well inside a request's 14 days. */
const LATER = T0 + 30 * HOUR;

const EVENTS = ["evthall01", "evthall02", "evthall03"];

async function db(extraEvents = 0): Promise<PGlite> {
  const pg = await freshDatabase();
  await pg.exec(
    membershipsSeedSql({
      users: [
        { id: OWNER, name: "Olive Owner" },
        { id: MANAGER, name: "Max Manager" },
        { id: STAFF, name: "Sam Staff" },
        { id: ANN, name: "Ann Lee" },
        { id: OTHER_OWNER, name: "Oscar Other" },
      ],
      venues: [
        { id: SHY, name: "Shy Lounge", staff: [{ userId: OWNER, role: "owner" }, { userId: MANAGER, role: "manager" }, { userId: STAFF, role: "staff" }] },
        { id: CORNER, name: "Corner Pocket", staff: [{ userId: OTHER_OWNER, role: "owner" }] },
      ],
      events: [
        ...EVENTS.map((id, i) => ({ id, name: ["Friday 9-ball", "Sunday 8-ball", "Monday 10-ball"][i], keyHash: String(i + 1).repeat(64) })),
        ...Array.from({ length: extraEvents }, (_, i) => ({ id: `evtbusy${String(i).padStart(3, "0")}`, name: `Busy ${i}`, keyHash: "f".repeat(64) })),
      ],
    }),
  );
  return pg;
}

type Audit = { actor: string | null; subject: string | null; action: string; detail: Record<string, unknown> };
async function audit(pg: PGlite): Promise<Audit[]> {
  const { rows } = await pg.query<Audit>(`select actor::text as actor, subject::text as subject, action, detail from public.audit_log where action like 'event.hall%' order by id`);
  return rows;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Every audit entry here holds ids only: an event id, venue ids and who did it (director or hall). */
function idsOnly(entries: Audit[]) {
  for (const e of entries) {
    assert.equal(e.subject, null, e.action);
    for (const [k, v] of Object.entries(e.detail)) {
      if (k === "eventId") assert.match(String(v), /^[a-z0-9]{6,16}$/, `${e.action} eventId`);
      else if (k === "venueId" || k === "from" || k === "replaced") assert.match(String(v), UUID, `${e.action} ${k}`);
      else if (k === "by") assert.ok(v === "director" || v === "hall", `${e.action} by`);
      else assert.fail(`${e.action} carries ${k}`);
    }
    assert.ok(!JSON.stringify(e).match(/Owner|Manager|Ann|Lounge|Pocket|ball/), `no names in ${e.action}`);
  }
}

test("an owner or manager links at once; plain staff and players wait for the hall; the hall accepts or turns down", async () => {
  const pg = await db();
  const store = pgliteMembershipsStore(pg);
  const run = store.run.bind(store);

  // The manager runs Shy Lounge: put there at once.
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, MANAGER, T0)), "linked");
  assert.equal(await run((tx) => tx.eventVenue("evthall01")), SHY);
  // Plain staff of the hall and a player both wait.
  assert.equal(await run((tx) => tx.hallAsk("evthall02", SHY, STAFF, T0 + 1)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evthall03", SHY, ANN, T0 + 2)), "waiting");
  assert.equal(await run((tx) => tx.eventVenue("evthall02")), null);
  // Asking again is still waiting, with no second entry.
  assert.equal(await run((tx) => tx.hallAsk("evthall03", SHY, ANN, T0 + 3)), "waiting");
  assert.deepEqual((await run((tx) => tx.hallRequests(SHY, OWNER, LATER)))?.map((r) => [r.eventId, r.askedAt]), [["evthall02", T0 + 1], ["evthall03", T0 + 2]]);
  // Only the hall's owner and managers see or answer them; another hall's owner too is turned away.
  for (const who of [STAFF, ANN, OTHER_OWNER]) {
    assert.equal(await run((tx) => tx.hallRequests(SHY, who, LATER)), null, who);
    assert.equal(await run((tx) => tx.hallAnswer("evthall02", SHY, who, true, T0 + 4)), "forbidden", who);
  }
  assert.equal(await run((tx) => tx.eventVenue("evthall02")), null);
  // Corner Pocket has nothing waiting; answering there is gone.
  assert.deepEqual(await run((tx) => tx.hallRequests(CORNER, OTHER_OWNER, LATER)), []);
  assert.equal(await run((tx) => tx.hallAnswer("evthall02", CORNER, OTHER_OWNER, true, T0 + 4)), "gone");

  assert.equal(await run((tx) => tx.hallAnswer("evthall02", SHY, OWNER, true, T0 + 5)), "accepted");
  assert.equal(await run((tx) => tx.eventVenue("evthall02")), SHY);
  assert.equal(await run((tx) => tx.hallAnswer("evthall03", SHY, MANAGER, false, T0 + 6)), "refused");
  assert.equal(await run((tx) => tx.eventVenue("evthall03")), null);
  assert.deepEqual(await run((tx) => tx.hallRequests(SHY, OWNER, LATER)), []);
  assert.deepEqual(await run((tx) => tx.hallState("evthall03", LATER)), {
    venue: null,
    request: { venueId: SHY, venueName: "Shy Lounge", status: "refused", askedAt: T0 + 2, answeredAt: T0 + 6 },
  });
  // The linked events are on the hall's events list (as staff linked them before).
  assert.deepEqual((await run((tx) => tx.venueEvents(SHY))).map((e) => e.eventId).sort(), ["evthall01", "evthall02"]);

  const entries = await audit(pg);
  assert.deepEqual(
    entries.map((e) => [e.action, e.actor, e.detail]),
    [
      ["event.hall_linked", MANAGER, { eventId: "evthall01", venueId: SHY, by: "director" }],
      ["event.hall_asked", STAFF, { eventId: "evthall02", venueId: SHY }],
      ["event.hall_asked", ANN, { eventId: "evthall03", venueId: SHY }],
      ["event.hall_accepted", OWNER, { eventId: "evthall02", venueId: SHY, by: "hall" }],
      ["event.hall_refused", MANAGER, { eventId: "evthall03", venueId: SHY }],
    ],
  );
  idsOnly(entries);
});

test("a refused hall can be asked again only after a day; another hall at once; a new ask replaces a waiting one", async () => {
  const pg = await db();
  const run = pgliteMembershipsStore(pg).run;
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0)), "waiting");
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, OWNER, false, T0 + HOUR)), "refused");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 2 * HOUR)), "refused-recently");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 25 * HOUR - 1)), "refused-recently");
  // Corner Pocket at once, then Shy Lounge again replaces it once the day has passed.
  assert.equal(await run((tx) => tx.hallAsk("evthall01", CORNER, ANN, T0 + 2 * HOUR)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 26 * HOUR)), "waiting");
  assert.deepEqual(await run((tx) => tx.hallRequests(CORNER, OTHER_OWNER, LATER)), []);
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", CORNER, OTHER_OWNER, true, T0 + 27 * HOUR)), "gone");
  assert.equal(await run((tx) => tx.eventVenue("evthall01")), null);
  const asked = (await audit(pg)).filter((e) => e.action === "event.hall_asked");
  assert.deepEqual(asked.map((e) => e.detail), [
    { eventId: "evthall01", venueId: SHY },
    { eventId: "evthall01", venueId: CORNER },
    { eventId: "evthall01", venueId: SHY, replaced: CORNER },
  ]);
  idsOnly(await audit(pg));
});

// The reviewer's three ways round the day after a no (PR 407 review, comment 8092738319):
// each one answered waiting at once while the refusal lived on the one request row.
test("a hall's no holds for the full day whatever else happens: ask another hall, take that back, or take the event off its hall", async () => {
  const pg = await db();
  const run = pgliteMembershipsStore(pg).run;
  const refused = async (event: string) => {
    assert.equal(await run((tx) => tx.hallAsk(event, SHY, ANN, T0)), "waiting");
    assert.equal(await run((tx) => tx.hallAnswer(event, SHY, OWNER, false, T0 + HOUR)), "refused");
  };
  // A: ask another hall, then the hall that said no.
  await refused("evthall01");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", CORNER, ANN, T0 + HOUR + 1)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + HOUR + 2)), "refused-recently");
  // The waiting request to Corner Pocket is untouched by that.
  assert.equal((await run((tx) => tx.hallState("evthall01", T0 + HOUR + 3))).request?.venueId, CORNER);
  // B: ask another hall, take it back, then the hall that said no.
  await refused("evthall02");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", CORNER, ANN, T0 + HOUR + 1)), "waiting");
  assert.equal(await run((tx) => tx.hallWithdraw("evthall02", ANN)), "withdrawn");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", SHY, ANN, T0 + HOUR + 2)), "refused-recently");
  // C: the director takes it off its hall while it is at none, then asks again.
  await refused("evthall03");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall03", ANN, "director")), "none");
  assert.equal(await run((tx) => tx.hallAsk("evthall03", SHY, ANN, T0 + HOUR + 2)), "refused-recently");
  // And all three together, then at a hall and off it again, still inside the day.
  assert.equal(await run((tx) => tx.hallAsk("evthall03", CORNER, OTHER_OWNER, T0 + 2 * HOUR)), "linked");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall03", null, "director")), "unlinked");
  assert.equal(await run((tx) => tx.hallAsk("evthall03", CORNER, ANN, T0 + 2 * HOUR + 1)), "waiting");
  assert.equal(await run((tx) => tx.hallWithdraw("evthall03", ANN)), "withdrawn");
  assert.equal(await run((tx) => tx.hallAsk("evthall03", SHY, ANN, T0 + 25 * HOUR - 1)), "refused-recently");
  // Once the day has passed, each can ask that hall again.
  for (const event of ["evthall01", "evthall02", "evthall03"]) {
    assert.equal(await run((tx) => tx.hallAsk(event, SHY, ANN, T0 + 25 * HOUR)), "waiting", event);
  }
  // Nothing else wrote to the audit log for the refused asks.
  const asks = (await audit(pg)).filter((e) => e.action === "event.hall_asked" && e.detail.venueId === SHY);
  assert.equal(asks.length, 6);
  idsOnly(await audit(pg));
});

test("a no ends early only when that hall puts the event there itself; a later no starts a new day", async () => {
  const pg = await db();
  const run = pgliteMembershipsStore(pg).run;
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0)), "waiting");
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, OWNER, false, T0 + HOUR)), "refused");
  // The hall's owner pastes the director link after all: it's there, and its no is gone.
  assert.equal(await run((tx) => tx.linkEvent("evthall01", SHY, OWNER, T0 + 2 * HOUR)), "linked");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall01", null, "director")), "unlinked");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 3 * HOUR)), "waiting");
  // A second no, a day after the first was made, holds a day from the second.
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, MANAGER, false, T0 + 30 * HOUR)), "refused");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 54 * HOUR - 1)), "refused-recently");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 54 * HOUR)), "waiting");
  // Only the record for the hall that said no; Corner Pocket was never in it.
  const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from public.event_hall_refusals`);
  assert.equal(rows[0].n, 0, "a no older than a day goes when the event asks again");
  // Refusals go with their event or their hall.
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, OWNER, false, T0 + 55 * HOUR)), "refused");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", CORNER, ANN, T0 + 55 * HOUR)), "waiting");
  assert.equal(await run((tx) => tx.hallAnswer("evthall02", CORNER, OTHER_OWNER, false, T0 + 56 * HOUR)), "refused");
  await pg.exec(`delete from public.tournaments where id = 'evthall01'; delete from venue.venues where id = '${CORNER}';`);
  const after = await pg.query<{ n: number }>(`select count(*)::int as n from public.event_hall_refusals`);
  assert.equal(after.rows[0].n, 0);
});

test("a request nobody answers in 14 days expires: off the hall's list and cap, can't be answered, and the director sees it", async () => {
  const pg = await db(50);
  const run = pgliteMembershipsStore(pg).run;
  // Fifty asked on day 0 fill the hall.
  for (let i = 0; i < 50; i++) assert.equal(await run((tx) => tx.hallAsk(`evtbusy${String(i).padStart(3, "0")}`, SHY, ANN, T0 + i)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 13 * DAY)), "busy");
  assert.equal((await run((tx) => tx.hallRequests(SHY, OWNER, T0 + 14 * DAY - 1)))?.length, 50);
  // Fourteen days on, the first has expired: off the list, out of the cap, and gone if answered.
  assert.equal((await run((tx) => tx.hallRequests(SHY, OWNER, T0 + 14 * DAY)))?.length, 49);
  assert.equal(await run((tx) => tx.hallAnswer("evtbusy000", SHY, OWNER, true, T0 + 14 * DAY)), "gone");
  assert.equal(await run((tx) => tx.eventVenue("evtbusy000")), null);
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 14 * DAY)), "waiting");
  // Its director sees the hall didn't answer.
  assert.deepEqual(await run((tx) => tx.hallState("evtbusy000", T0 + 14 * DAY)), {
    venue: null,
    request: { venueId: SHY, venueName: "Shy Lounge", status: "expired", askedAt: T0, answeredAt: null },
  });
  assert.equal((await run((tx) => tx.hallState("evtbusy001", T0 + 14 * DAY))).request?.status, "waiting");
  // Asking the same hall again starts a fresh 14 days (it was full until evtbusy001 expires).
  assert.equal(await run((tx) => tx.hallAsk("evtbusy000", SHY, ANN, T0 + 14 * DAY)), "busy");
  assert.equal(await run((tx) => tx.hallAsk("evtbusy000", SHY, ANN, T0 + 14 * DAY + 1)), "waiting");
  assert.equal((await run((tx) => tx.hallState("evtbusy000", T0 + 14 * DAY + 2))).request?.askedAt, T0 + 14 * DAY + 1);
  assert.equal(await run((tx) => tx.hallAnswer("evtbusy000", SHY, OWNER, true, T0 + 15 * DAY)), "accepted");
  // A re-ask of the same hall says nothing was replaced.
  const again = (await audit(pg)).filter((e) => e.action === "event.hall_asked" && e.detail.eventId === "evtbusy000");
  assert.deepEqual(again.map((e) => e.detail), [{ eventId: "evtbusy000", venueId: SHY }, { eventId: "evtbusy000", venueId: SHY }]);
});

test("at most 50 requests wait at one hall", async () => {
  const pg = await db(51);
  const run = pgliteMembershipsStore(pg).run;
  for (let i = 0; i < 50; i++) assert.equal(await run((tx) => tx.hallAsk(`evtbusy${String(i).padStart(3, "0")}`, SHY, ANN, T0 + i)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evtbusy050", SHY, ANN, T0 + 60)), "busy");
  // Asking again for one already waiting still answers waiting; another hall still takes it.
  assert.equal(await run((tx) => tx.hallAsk("evtbusy000", SHY, ANN, T0 + 61)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evtbusy050", CORNER, ANN, T0 + 62)), "waiting");
  // An owner of the hall still links at once.
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, OWNER, T0 + 63)), "linked");
  // Once one is answered, there is room again.
  assert.equal(await run((tx) => tx.hallAnswer("evtbusy001", SHY, OWNER, false, T0 + 64)), "refused");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", SHY, ANN, T0 + 65)), "waiting");
  assert.equal((await run((tx) => tx.hallRequests(SHY, OWNER, LATER)))?.length, 50);
});

test("taking a request back, accepting a move from another hall, unlinking by the director or the hall", async () => {
  const pg = await db();
  const run = pgliteMembershipsStore(pg).run;
  assert.equal(await run((tx) => tx.hallAsk("evthall01", CORNER, OTHER_OWNER, T0)), "linked");
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0 + 1)), "waiting");
  // While it waits, the event is still at Corner Pocket, and the director sees both.
  assert.deepEqual(await run((tx) => tx.hallState("evthall01", LATER)), {
    venue: { venueId: CORNER, venueName: "Corner Pocket" },
    request: { venueId: SHY, venueName: "Shy Lounge", status: "waiting", askedAt: T0 + 1, answeredAt: null },
  });
  // Taking it off Corner Pocket keeps the waiting request to Shy Lounge.
  assert.equal(await run((tx) => tx.unlinkEvent("evthall01", null, "director")), "unlinked");
  assert.equal((await run((tx) => tx.hallState("evthall01", LATER))).request?.status, "waiting");
  assert.equal(await run((tx) => tx.hallWithdraw("evthall01", null)), "withdrawn");
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, OWNER, true, T0 + 2)), "gone");
  assert.deepEqual(await run((tx) => tx.hallState("evthall01", LATER)), { venue: null, request: null });

  // Accepting moves it from the hall it was at, and says from where.
  assert.equal(await run((tx) => tx.hallAsk("evthall02", CORNER, OTHER_OWNER, T0 + 3)), "linked");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", SHY, ANN, T0 + 4)), "waiting");
  assert.equal(await run((tx) => tx.hallAnswer("evthall02", SHY, MANAGER, true, T0 + 5)), "accepted");
  assert.equal(await run((tx) => tx.eventVenue("evthall02")), SHY);
  assert.deepEqual((await run((tx) => tx.hallState("evthall02", LATER))).request, null);
  // The hall's plain staff and another hall's owner can't take it off; its owner can, and the answered request goes too.
  assert.equal(await run((tx) => tx.unlinkEvent("evthall02", STAFF, "hall")), "forbidden");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall02", OTHER_OWNER, "hall")), "forbidden");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall02", OWNER, "hall")), "unlinked");
  assert.deepEqual(await run((tx) => tx.hallState("evthall02", LATER)), { venue: null, request: null });
  // A hall can't take off what is at no hall.
  assert.equal(await run((tx) => tx.unlinkEvent("evthall02", OWNER, "hall")), "forbidden");
  assert.equal(await run((tx) => tx.unlinkEvent("evthall02", null, "director")), "none");

  // A hall that pastes the director link puts it there at once and clears a waiting request.
  assert.equal(await run((tx) => tx.hallAsk("evthall03", SHY, ANN, T0 + 6)), "waiting");
  assert.equal(await run((tx) => tx.linkEvent("evthall03", CORNER, OTHER_OWNER, T0 + 7)), "linked");
  assert.deepEqual(await run((tx) => tx.hallRequests(SHY, OWNER, LATER)), []);

  const entries = await audit(pg);
  assert.deepEqual(
    entries.map((e) => [e.action, e.actor, e.detail]),
    [
      ["event.hall_linked", OTHER_OWNER, { eventId: "evthall01", venueId: CORNER, by: "director" }],
      ["event.hall_asked", ANN, { eventId: "evthall01", venueId: SHY }],
      ["event.hall_unlinked", null, { eventId: "evthall01", venueId: CORNER, by: "director" }],
      ["event.hall_ask_withdrawn", null, { eventId: "evthall01", venueId: SHY }],
      ["event.hall_linked", OTHER_OWNER, { eventId: "evthall02", venueId: CORNER, by: "director" }],
      ["event.hall_asked", ANN, { eventId: "evthall02", venueId: SHY }],
      ["event.hall_accepted", MANAGER, { eventId: "evthall02", venueId: SHY, from: CORNER, by: "hall" }],
      ["event.hall_unlinked", OWNER, { eventId: "evthall02", venueId: SHY, by: "hall" }],
      ["event.hall_asked", ANN, { eventId: "evthall03", venueId: SHY }],
      ["event.hall_linked", OTHER_OWNER, { eventId: "evthall03", venueId: CORNER, by: "hall" }],
    ],
  );
  idsOnly(entries);
});

test("requests go with their event or their hall", async () => {
  const pg = await db();
  const run = pgliteMembershipsStore(pg).run;
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0)), "waiting");
  assert.equal(await run((tx) => tx.hallAsk("evthall02", CORNER, ANN, T0)), "waiting");
  await pg.exec(`delete from public.tournaments where id = 'evthall01'; delete from venue.venues where id = '${CORNER}';`);
  const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from public.event_hall_requests`);
  assert.equal(rows[0].n, 0);
});

test("nobody changes where an event is but through 0243's functions: not the server's role, not the public roles", async () => {
  const pg = await db();
  const as = (role: string, sql: string) =>
    pg.transaction(async (tx) => {
      await tx.query(`set local role ${role}`);
      await tx.query(sql);
    });
  const writes = [
    `insert into public.event_venues (event_id, venue_id) values ('evthall01', '${SHY}')`,
    `update public.event_venues set venue_id = '${SHY}'`,
    `delete from public.event_venues`,
    `select * from public.event_hall_requests`,
    `insert into public.event_hall_requests (event_id, venue_id, status, asked_at) values ('evthall01', '${SHY}', 'waiting', now())`,
    `select * from public.event_hall_refusals`,
    `insert into public.event_hall_refusals (event_id, venue_id, refused_at) values ('evthall01', '${SHY}', now())`,
    `delete from public.event_hall_refusals`,
    `select public.event_hall_runs('${SHY}', '${OWNER}')`,
    `select public.event_hall_put('evthall01', '${SHY}', '${OWNER}', now(), 'event.hall_linked', 'hall')`,
  ];
  for (const role of ["runout_server", "anon", "authenticated"]) {
    for (const sql of writes) await assert.rejects(as(role, sql), /permission denied/, `${role}: ${sql}`);
  }
  // The server role still reads where events are (member prices, rankings).
  await as("runout_server", "select * from public.event_venues");
  for (const role of ["anon", "authenticated"]) {
    for (const fn of [
      `public.server_event_hall_ask('evthall01', '${SHY}', '${OWNER}', now())`,
      `public.server_event_hall_withdraw('evthall01', null)`,
      `public.server_event_hall_answer('evthall01', '${SHY}', '${OWNER}', true, now())`,
      `public.server_event_hall_link('evthall01', '${SHY}', '${OWNER}', now())`,
      `public.server_event_hall_unlink('evthall01', null, 'director')`,
      `public.server_event_hall_requests('${SHY}', '${OWNER}', now())`,
      `public.server_event_hall_state('evthall01', now())`,
    ]) {
      await assert.rejects(as(role, `select ${fn}`), /permission denied/, `${role}: ${fn}`);
    }
  }
  const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from public.event_venues`);
  assert.equal(rows[0].n, 0);
});

test("0243 runs twice with the same result", async () => {
  const pg = await db();
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../supabase/migrations/0243_event_hall_requests.sql", import.meta.url), "utf8");
  await pg.exec(sql);
  const run = pgliteMembershipsStore(pg).run;
  assert.equal(await run((tx) => tx.hallAsk("evthall01", SHY, ANN, T0)), "waiting");
  assert.equal(await run((tx) => tx.hallAnswer("evthall01", SHY, OWNER, true, T0 + 1)), "accepted");
  const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from public.audit_log where action like 'event.hall%'`);
  assert.equal(rows[0].n, 2);
});
