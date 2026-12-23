// POS2 test-first (tests/pos2-contract.md) A4: a clock on screen and the server's running
// total agree to the cent at a fixed clock, across a peak boundary, whatever the phone's
// own clock says. Also how venue mode writes money and times.
import test from "node:test";
import assert from "node:assert/strict";
import { CLOSE_TAB_LATER, floorView, freeTables, serverNow, shownTableTimeCents, tabView } from "../lib/venue/floor-view.ts";
import { elapsedText, formatCents, rateText, venueClock } from "../lib/venue/format.ts";
import { ANN_STARTED, AS_OF, AS_OF_MS, MIN, T1, T2, T3, T4, TAB_ANN, TAB_BO, TT_ANN, TT_ANN_OLD, TZ, VENUE, centsAt, floorReply, tableTime } from "./pos2-fakes.ts";

const annNow = () => floorReply().tabs[0].tableTimes[1];

test("A4 at the reply's own clock the phone shows exactly the server's soFarCents", () => {
  const tt = annNow();
  assert.equal(tt.soFarCents, 1800, "16:30 to 18:00 Friday, all before peak: 1.5 h at $12");
  assert.equal(shownTableTimeCents(tt, AS_OF_MS), tt.soFarCents);
});

test("A4 across the peak boundary the phone matches the domain rule to the cent", () => {
  const tt = annNow();
  for (const later of [1, 29, 30, 31, 60, 61, 119, 120, 241]) {
    const at = AS_OF_MS + later * MIN;
    assert.equal(shownTableTimeCents(tt, at), centsAt(tt, at), `${later} min after 18:00`);
  }
  assert.equal(shownTableTimeCents(tt, AS_OF_MS + 60 * MIN), 3200, "the 17:30 block bills normal, the 18:30 half hour bills peak");
});

test("A4 ended table time stays at its ended total however late it is read", () => {
  const old = floorReply().tabs[0].tableTimes[0];
  assert.equal(old.tableTimeId, TT_ANN_OLD);
  assert.equal(shownTableTimeCents(old, AS_OF_MS), 1800);
  assert.equal(shownTableTimeCents(old, AS_OF_MS + 600 * MIN), 1800);
});

test("A4 the server's clock moves on by the phone's elapsed time, never by the phone's own clock reading", () => {
  const phoneAhead = AS_OF_MS + 7 * MIN; // the phone's clock is 7 minutes fast
  assert.equal(serverNow(AS_OF, phoneAhead, phoneAhead), AS_OF_MS);
  assert.equal(serverNow(AS_OF, phoneAhead, phoneAhead + 5_000), AS_OF_MS + 5_000);
  assert.equal(serverNow(AS_OF, phoneAhead, phoneAhead - 60_000), AS_OF_MS, "a phone clock set back never runs the bill backwards");
});

test("A4 the floor row and the tab total agree with the server's totals at receipt and later", () => {
  const reply = floorReply();
  const receivedAt = 9_000_000; // any phone clock
  const now = floorView({ reply, receivedAtMs: receivedAt }, receivedAt, true);
  const row = now.tables.find((t) => t.tableId === T1)!;
  assert.equal(row.cents, reply.tabs[0].tableTimes[1].soFarCents);
  assert.equal(row.amount, "$18.00");
  const annTab = now.tabs.find((t) => t.tabId === TAB_ANN)!;
  assert.equal(annTab.cents, reply.tabs[0].tableCents);
  assert.equal(annTab.cents, 3600);
  assert.equal(annTab.amount, "$36.00");

  const later = floorView({ reply, receivedAtMs: receivedAt }, receivedAt + 60 * MIN, true);
  assert.equal(later.tables.find((t) => t.tableId === T1)!.cents, 3200);
  assert.equal(later.tables.find((t) => t.tableId === T1)!.elapsed, "2:30");
  assert.equal(later.tabs.find((t) => t.tabId === TAB_ANN)!.cents, 1800 + 3200);
});

test("A4 every table shows its state, and only the buttons that state allows", () => {
  const view = floorView({ reply: floorReply(), receivedAtMs: 1 }, 1, true);
  assert.equal(view.venueId, VENUE);
  assert.deepEqual(
    view.tables.map((t) => [t.title, t.status, t.canStart, t.canEnd, t.canMove]),
    [
      ["Table 1", "playing", false, true, true],
      ["Table 2", "free", true, false, false],
      ["Table 3", "maintenance", false, false, false],
      ["Snooker", "free", true, false, false],
    ],
  );
  const playing = view.tables[0];
  assert.equal(playing.tableTimeId, TT_ANN);
  assert.equal(playing.tabId, TAB_ANN);
  assert.equal(playing.tabLabel, "Ann");
  assert.equal(playing.playerLabel, "Ann and Cy");
  assert.equal(playing.startedText, "Started 4:30 PM");
  assert.equal(playing.elapsed, "1:30");
  const free = view.tables[1];
  assert.deepEqual([free.tableTimeId, free.tabLabel, free.elapsed, free.cents, free.amount, free.startedText], [null, null, null, null, null, null]);
});

test("A4 a table with table time running shows as playing whatever its stored status", () => {
  const reply = floorReply();
  reply.tables[0] = { ...reply.tables[0], status: "maintenance" };
  assert.equal(floorView({ reply, receivedAtMs: 1 }, 1, true).tables[0].status, "playing");
});

test("A4 a playing table can't move when no other table is free", () => {
  const reply = floorReply();
  reply.tables = reply.tables.map((t) => (t.tableId === T1 ? t : { ...t, status: "inactive" as const }));
  assert.equal(floorView({ reply, receivedAtMs: 1 }, 1, true).tables[0].canMove, false);
  assert.deepEqual(freeTables(floorReply(), T1).map((t) => t.tableId), [T2, T4]);
  assert.deepEqual(freeTables(floorReply(), T2).map((t) => t.tableId), [T4]);
  assert.ok(!freeTables(floorReply(), null).some((t) => t.tableId === T3), "maintenance is never free");
});

test("A4 starts offer active rates only, by sort order; open tabs are listed oldest first", () => {
  const view = floorView({ reply: floorReply(), receivedAtMs: 1 }, 1, false);
  assert.deepEqual(view.rates.map((r) => r.label), ["Standard"]);
  assert.deepEqual(
    view.tabs.map((t) => [t.label, t.amount, t.running, t.startedText, t.path]),
    [
      ["Ann", "$36.00", 1, "Started 15:00", `/venue/${VENUE}/tab/${TAB_ANN}`],
      ["Bo", "$0.00", 0, "Started 18:00", `/venue/${VENUE}/tab/${TAB_BO}`],
    ],
  );
});

test("A4 a tab lists every stretch of table time with its own total; Close tab waits for checkout", () => {
  const reply = floorReply();
  const view = tabView({ tab: reply.tabs[0], tables: reply.tables, timezone: TZ, asOf: AS_OF, receivedAtMs: 50, phoneNowMs: 50, hour12: true });
  assert.equal(view.label, "Ann");
  assert.equal(view.closed, false);
  assert.deepEqual(
    view.lines.map((l) => [l.tableTitle, l.rate, l.startedText, l.endedText, l.elapsed, l.amount, l.running]),
    [
      ["Table 2", "$12.00/h ($16.00/h peak)", "3:00 PM", "4:30 PM", "1:30", "$18.00", false],
      ["Table 1", "$12.00/h ($16.00/h peak)", "4:30 PM", null, "1:30", "$18.00", true],
    ],
  );
  assert.equal(view.cents, reply.tabs[0].tableCents);
  assert.equal(view.amount, "$36.00");
  assert.deepEqual(view.closeTab, { enabled: false, note: CLOSE_TAB_LATER });
  assert.equal(CLOSE_TAB_LATER, "Closing a tab comes with checkout.");
});

test("A4 a closed tab reads as closed, and a table no longer on the floor list reads as Table", () => {
  const tt = tableTime({ tableTimeId: TT_ANN, tableId: "77777777-7777-4777-8777-777777777777", tabId: TAB_ANN, startedAt: ANN_STARTED, endedAt: AS_OF });
  const closed = { ...floorReply().tabs[0], endedAt: AS_OF, tableTimes: [tt], tableCents: tt.soFarCents };
  const view = tabView({ tab: closed, tables: floorReply().tables, timezone: TZ, asOf: AS_OF, receivedAtMs: 0, phoneNowMs: 3 * 60 * MIN, hour12: true });
  assert.equal(view.closed, true);
  assert.equal(view.lines[0].tableTitle, "Table");
  assert.equal(view.cents, 1800, "an ended stretch doesn't grow");
});

test("money is written as dollars and cents, by hand", () => {
  assert.equal(formatCents(0, "CAD"), "$0.00");
  assert.equal(formatCents(5, "CAD"), "$0.05");
  assert.equal(formatCents(123405, "CAD"), "$1,234.05");
  assert.equal(formatCents(100_000_000, "CAD"), "$1,000,000.00");
  assert.equal(formatCents(1250, "USD"), "$12.50");
  assert.equal(formatCents(1250, "EUR"), "12.50 EUR");
  for (const bad of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => formatCents(bad, "CAD"), TypeError, String(bad));
  assert.equal(rateText(1200, 1600, "CAD"), "$12.00/h ($16.00/h peak)");
  assert.equal(rateText(900, null, "CAD"), "$9.00/h");
});

test("play time is h:mm, whole minutes rounded down", () => {
  assert.equal(elapsedText(0), "0:00");
  assert.equal(elapsedText(59_999), "0:00");
  assert.equal(elapsedText(5 * MIN), "0:05");
  assert.equal(elapsedText(90 * MIN + 59_000), "1:30");
  assert.equal(elapsedText(12 * 60 * MIN), "12:00");
  assert.equal(elapsedText(-5), "0:00");
});

test("times are on the venue's clock, in 12 or 24 hours", () => {
  assert.equal(venueClock(AS_OF_MS, TZ, true), "6:00 PM");
  assert.equal(venueClock(AS_OF_MS, TZ, false), "18:00");
  assert.equal(venueClock(Date.parse("2026-12-12T05:00:00Z"), TZ, true), "12:00 AM");
  assert.equal(venueClock(Date.parse("2026-12-12T05:00:00Z"), TZ, false), "00:00");
  assert.equal(venueClock(Date.parse("2026-12-11T17:05:00Z"), TZ, true), "12:05 PM");
  assert.equal(venueClock(AS_OF_MS, "Europe/London", false), "23:00", "the venue's zone, not the phone's");
});
