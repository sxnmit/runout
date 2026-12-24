// POS2 (tests/pos2-contract.md): what the floor and tab screens show, from POS1's replies.
// Money and clocks are worked out at the server's clock: `serverNow` moves the reply's
// `asOf` on by the time passed on this phone since the reply arrived, so a phone whose own
// clock is wrong still shows the server's totals. Pure.

import type { FloorRate, FloorReply, FloorTab, FloorTable, FloorTableTime } from "@runout/api/venue-floor-contract";
import { tableTimeSoFarCents } from "@runout/domain/venue-floor";
import { tabPath } from "./entry.ts";
import { elapsedText, formatCents, rateText, venueClock } from "./format.ts";

/** A floor reply and when it arrived, on this phone's clock. */
export type Received = { reply: FloorReply; receivedAtMs: number };

export const CLOSE_TAB_LATER = "Closing a tab comes with checkout.";

/** The server's clock now: asOf plus the phone time passed since `receivedAtMs`, never before asOf. */
export function serverNow(asOf: string, receivedAtMs: number, phoneNowMs: number): number {
  return Date.parse(asOf) + Math.max(0, phoneNowMs - receivedAtMs);
}

/** What one stretch of table time costs at `atMs` (the server's clock), from its own snapshot (tableTimeSoFarCents). */
export function shownTableTimeCents(tt: FloorTableTime, atMs: number): number {
  return tableTimeSoFarCents(
    {
      startedAtMs: Date.parse(tt.startedAt),
      endedAtMs: tt.endedAt === null ? null : Date.parse(tt.endedAt),
      hourlyCents: tt.hourlyCents,
      peakHourlyCents: tt.peakHourlyCents,
      timezone: tt.timezone,
      peakDays: tt.peakDays,
      peakStartHour: tt.peakStartHour,
      peakEndHour: tt.peakEndHour,
    },
    atMs,
  );
}

/** A table's name, else "Table <number>". */
export const tableTitle = (table: Pick<FloorTable, "name" | "number">): string => table.name ?? `Table ${table.number}`;

/** How long a stretch has run at `atMs`: to its end once ended. */
const playedMs = (tt: FloorTableTime, atMs: number) => (tt.endedAt === null ? atMs : Date.parse(tt.endedAt)) - Date.parse(tt.startedAt);

const byStart = (a: { startedAt: string }, b: { startedAt: string }) => Date.parse(a.startedAt) - Date.parse(b.startedAt);

export type TableStatus = "free" | "playing" | "inactive" | "maintenance";

export type TableRow = {
  tableId: string;
  number: number;
  /** The table's name, else "Table <number>". */
  title: string;
  /** playing whenever table time runs on it, whatever its stored status. */
  status: TableStatus;
  tableTimeId: string | null;
  tabId: string | null;
  tabLabel: string | null;
  /** The table time's own name, when staff gave one. */
  playerLabel: string | null;
  /** Venue clock, "Started 9:42 PM". */
  startedText: string | null;
  /** elapsedText of the play so far. */
  elapsed: string | null;
  cents: number | null;
  /** formatCents of cents. */
  amount: string | null;
  canStart: boolean;
  canEnd: boolean;
  canMove: boolean;
};

export type TabRow = { tabId: string; label: string; cents: number; amount: string; running: number; startedText: string; path: string };

export type FloorView = {
  venueId: string;
  currency: string;
  timezone: string;
  /** By number, as the reply lists them. */
  tables: TableRow[];
  /** Open tabs, oldest first. */
  tabs: TabRow[];
  /** Active rates only, by sortOrder then label: the ones a start may use. */
  rates: FloorRate[];
};

export function floorView(received: Received, phoneNowMs: number, hour12: boolean): FloorView {
  const { reply, receivedAtMs } = received;
  const at = serverNow(reply.asOf, receivedAtMs, phoneNowMs);
  const clock = (iso: string) => venueClock(Date.parse(iso), reply.timezone, hour12);
  const running = new Map<string, { tt: FloorTableTime; tab: FloorTab }>();
  for (const tab of reply.tabs) for (const tt of tab.tableTimes) if (tt.endedAt === null) running.set(tt.tableTimeId, { tt, tab });
  const rates = reply.rates.filter((r) => r.active).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));

  const tables = reply.tables.map((table): TableRow => {
    const title = tableTitle(table);
    const live = table.tableTimeId === null ? null : (running.get(table.tableTimeId) ?? null);
    if (table.tableTimeId !== null) {
      const cents = live ? shownTableTimeCents(live.tt, at) : null;
      return {
        tableId: table.tableId,
        number: table.number,
        title,
        status: "playing",
        tableTimeId: table.tableTimeId,
        tabId: live?.tab.tabId ?? null,
        tabLabel: live?.tab.label ?? null,
        playerLabel: live?.tt.label ?? null,
        startedText: live ? `Started ${clock(live.tt.startedAt)}` : null,
        elapsed: live ? elapsedText(playedMs(live.tt, at)) : null,
        cents,
        amount: cents === null || !live ? null : formatCents(cents, live.tt.currency),
        canStart: false,
        canEnd: true,
        canMove: freeTables(reply, table.tableId).length > 0,
      };
    }
    const status: TableStatus = table.status === "available" ? "free" : table.status;
    return {
      tableId: table.tableId,
      number: table.number,
      title,
      status,
      tableTimeId: null,
      tabId: null,
      tabLabel: null,
      playerLabel: null,
      startedText: null,
      elapsed: null,
      cents: null,
      amount: null,
      canStart: status === "free" && rates.length > 0,
      canEnd: false,
      canMove: false,
    };
  });

  const tabs = reply.tabs
    .filter((tab) => tab.endedAt === null)
    .sort(byStart)
    .map((tab): TabRow => {
      // Table time so far plus the food and drink on it (POS3: the server's own itemsCents).
      const cents = tab.tableTimes.reduce((sum, tt) => sum + shownTableTimeCents(tt, at), 0) + tab.itemsCents;
      return {
        tabId: tab.tabId,
        label: tab.label,
        cents,
        amount: formatCents(cents, tab.currency),
        running: tab.tableTimes.filter((tt) => tt.endedAt === null).length,
        startedText: `Started ${clock(tab.startedAt)}`,
        path: tabPath(reply.venueId, tab.tabId),
      };
    });

  return { venueId: reply.venueId, currency: reply.currency, timezone: reply.timezone, tables, tabs, rates };
}

export type TabLine = {
  tableTimeId: string;
  /** The table's title from the floor's tables, else "Table". */
  tableTitle: string;
  rate: string;
  startedText: string;
  endedText: string | null;
  elapsed: string;
  cents: number;
  amount: string;
  running: boolean;
};

export type TabView = {
  tabId: string;
  label: string;
  closed: boolean;
  /** Oldest first. */
  lines: TabLine[];
  cents: number;
  amount: string;
  /** Always disabled in POS2, with CLOSE_TAB_LATER. */
  closeTab: { enabled: false; note: typeof CLOSE_TAB_LATER };
};

export function tabView(input: { tab: FloorTab; tables: readonly FloorTable[]; timezone: string; asOf: string; receivedAtMs: number; phoneNowMs: number; hour12: boolean }): TabView {
  const { tab, tables, timezone, hour12 } = input;
  const at = serverNow(input.asOf, input.receivedAtMs, input.phoneNowMs);
  const clock = (iso: string) => venueClock(Date.parse(iso), timezone, hour12);
  const titles = new Map(tables.map((t) => [t.tableId, tableTitle(t)]));
  const lines = [...tab.tableTimes].sort(byStart).map((tt): TabLine => {
    const cents = shownTableTimeCents(tt, at);
    return {
      tableTimeId: tt.tableTimeId,
      tableTitle: titles.get(tt.tableId) ?? "Table",
      rate: rateText(tt.hourlyCents, tt.peakHourlyCents, tt.currency),
      startedText: clock(tt.startedAt),
      endedText: tt.endedAt === null ? null : clock(tt.endedAt),
      elapsed: elapsedText(playedMs(tt, at)),
      cents,
      amount: formatCents(cents, tt.currency),
      running: tt.endedAt === null,
    };
  });
  const cents = lines.reduce((sum, l) => sum + l.cents, 0);
  return {
    tabId: tab.tabId,
    label: tab.label,
    closed: tab.endedAt !== null,
    lines,
    cents,
    amount: formatCents(cents, tab.currency),
    closeTab: { enabled: false, note: CLOSE_TAB_LATER },
  };
}

/** Tables a table time could move to: available, nothing running, not `exceptTableId`. By number. */
export function freeTables(reply: FloorReply, exceptTableId: string | null): FloorTable[] {
  return reply.tables.filter((t) => t.status === "available" && t.tableTimeId === null && t.tableId !== exceptTableId).sort((a, b) => a.number - b.number);
}
