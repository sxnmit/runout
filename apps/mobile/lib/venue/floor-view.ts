// POS2 (tests/pos2-contract.md): what the floor and tab screens show, from POS1's replies.
// Money and clocks are worked out at the server's clock: `serverNow` moves the reply's
// `asOf` on by the time passed on this phone since the reply arrived, so a phone whose own
// clock is wrong still shows the server's totals. Pure.
// Test-first stub: the Builder fills it in.

import type { FloorRate, FloorReply, FloorTab, FloorTable, FloorTableTime } from "@runout/api/venue-floor-contract";

/** A floor reply and when it arrived, on this phone's clock. */
export type Received = { reply: FloorReply; receivedAtMs: number };

export const CLOSE_TAB_LATER = "Closing a tab comes with checkout.";

/** The server's clock now: asOf plus the phone time passed since `receivedAtMs`, never before asOf. */
export function serverNow(asOf: string, receivedAtMs: number, phoneNowMs: number): number {
  void asOf;
  void receivedAtMs;
  void phoneNowMs;
  throw new Error("POS2: serverNow is not built yet");
}

/** What one stretch of table time costs at `atMs` (the server's clock), from its own snapshot (tableTimeSoFarCents). */
export function shownTableTimeCents(tt: FloorTableTime, atMs: number): number {
  void tt;
  void atMs;
  throw new Error("POS2: shownTableTimeCents is not built yet");
}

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
  void received;
  void phoneNowMs;
  void hour12;
  throw new Error("POS2: floorView is not built yet");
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
  void input;
  throw new Error("POS2: tabView is not built yet");
}

/** Tables a table time could move to: available, nothing running, not `exceptTableId`. By number. */
export function freeTables(reply: FloorReply, exceptTableId: string | null): FloorTable[] {
  void reply;
  void exceptTableId;
  throw new Error("POS2: freeTables is not built yet");
}
