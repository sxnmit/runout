// The floor through the server (POS1, logic migration slices 6 and 7): the
// venue's tables, rates, table time and tabs. The caller is a verified user
// id (staff-token.ts); what they may do is floorRefusal in
// @runout/domain/venue-floor, asked with their role read in the same
// transaction as the step (venue-floor-store.ts), before anything else is
// read. Names are cleaned and limited here, exactly as 0006 does; everything
// else 0006 decides (a busy table, an inactive one, a turned-off rate, a
// closed tab, the price, the clock, who opened and closed it) its triggers
// still decide, through 0221's functions, and their words come back as the
// answer. A busy table answers TABLE_IN_USE; a table, rate, tab or table time
// the venue doesn't have answers not-found naming the field. Running totals
// come from the domain at the server's clock. No HTTP here
// (venue-floor-handle.ts) and no SQL (packages/db/src/venue-floor-store.ts).

import {
  checkFloorLabel,
  floorRefusal,
  MANAGERS_ONLY,
  NO_SUCH_VENUE,
  TABLE_IN_USE,
  tabTableCents,
  tableTimeSoFarCents,
  type FloorAction,
  type TableTimeSnapshot,
} from "@runout/domain/venue-floor";
import { isVenueRole } from "@runout/domain/venue-access";
import { lineCents } from "@runout/domain/venue-menu";
import { orderSubtotalCents } from "@runout/domain/venue";
import type { FloorCalls, FloorRateRow, FloorTableRow, FloorTableTimeRow, FloorTabRow, Store, TabLineRow } from "@runout/db/server";
import type { TabLine } from "../venue-menu-contract.ts";
import type {
  AddRateBody,
  AddTableBody,
  ChangeRateBody,
  ChangeTableBody,
  EndTableTimeReply,
  FloorRate,
  FloorRateReply,
  FloorReply,
  FloorTab,
  FloorTable,
  FloorTableReply,
  FloorTableSize,
  FloorTableStatus,
  FloorTableTime,
  FloorTabReply,
  MoveTableTimeBody,
  MoveTableTimeReply,
  StartTableTimeBody,
  StartTableTimeReply,
} from "../venue-floor-contract.ts";
import { codeOf } from "./http.ts";

export type FloorRefused = { ok: false; code: "not-found" | "forbidden" | "invalid" | "conflict"; message: string; field?: string };
export type FloorOutcome<T> = { ok: true; reply: T } | FloorRefused;

/** Who is asking, where, and the server's clock (milliseconds) the totals are read at. */
export type FloorInput = { store: Store; venueId: string | null; userId: string; now: number };

const RAISED = "P0001"; // a trigger's or 0006 function's `raise exception`
const DUPLICATE = "23505"; // venue.tables' (venue_id, number) key
const NO_RIGHT = "42501"; // 0221's own role check: a role changed between the read and the step

/** 0006's answers that name a row the venue doesn't have, by the field they are about. */
const NOT_FOUND: Record<string, string> = {
  "That table was not found.": "tableId",
  "That rate was not found. Pick one of this venue's rates.": "rateId",
  "That tab was not found. Pick an open tab at this venue.": "tabId",
  "That session was not found.": "tableTimeId",
};
/** start_session's and open_session's words for a busy table, both. */
const BUSY = /already has a session running/;
/** The longest table name and rate label 0005 takes. */
const MAX_NAME = 40;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : "");
const refused = (code: FloorRefused["code"], message: string, field?: string): FloorRefused => ({ ok: false, code, message, ...(field ? { field } : {}) });
const missing = (field: string, what: string) => refused("not-found", `There is no such ${what} at this venue.`, field);

/** A database refusal as an answer, or null when it is not one of ours (then it is a server error). */
function answerOf(e: unknown, action: FloorAction): FloorRefused | null {
  const code = codeOf(e);
  if (code === NO_RIGHT) {
    return action === "change-tables" || action === "change-rates" ? refused("forbidden", MANAGERS_ONLY) : refused("not-found", NO_SUCH_VENUE);
  }
  if (code === DUPLICATE && action === "change-tables") return refused("conflict", "That number is already used by another table at this venue.", "number");
  if (code !== RAISED) return null;
  const message = messageOf(e);
  if (BUSY.test(message)) return refused("conflict", TABLE_IN_USE);
  const field = NOT_FOUND[message];
  if (field) return refused("not-found", message, field);
  if (message === "Pick a table.") return refused("invalid", message, "tableId");
  return refused("conflict", message);
}

/**
 * One step at the venue's floor: refused for the caller's role first (no role,
 * or no such venue, is NO_SUCH_VENUE; staff on tables and rates is
 * MANAGERS_ONLY), then `fn` with the calls; 0006's refusals become answers.
 */
async function atFloor<T>(input: FloorInput, action: FloorAction, fn: (calls: FloorCalls) => Promise<FloorOutcome<T>>): Promise<FloorOutcome<T> | null> {
  const { store, venueId, userId } = input;
  if (!store.floor) return null;
  if (venueId === null) return refused("not-found", NO_SUCH_VENUE);
  const byRole = (role: string | null): FloorRefused | undefined => {
    const no = floorRefusal(isVenueRole(role) ? role : null, action);
    return no === null ? undefined : refused(no.code, no.message);
  };
  try {
    return await store.floor.atFloor(venueId, userId, byRole, fn);
  } catch (e) {
    const answer = answerOf(e, action);
    if (answer) return answer;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();
export const snapshotOf = (t: FloorTableTimeRow): TableTimeSnapshot => ({
  startedAtMs: t.startedAtMs,
  endedAtMs: t.endedAtMs,
  hourlyCents: t.hourlyCents,
  peakHourlyCents: t.peakHourlyCents,
  timezone: t.timezone,
  peakDays: t.peakDays,
  peakStartHour: t.peakStartHour,
  peakEndHour: t.peakEndHour,
});

const tableTimeOf = (t: FloorTableTimeRow, asOf: number): FloorTableTime => ({
  tableTimeId: t.tableTimeId,
  tableId: t.tableId,
  tabId: t.tabId,
  rateId: t.rateId,
  label: t.label,
  hourlyCents: t.hourlyCents,
  peakHourlyCents: t.peakHourlyCents,
  currency: t.currency,
  timezone: t.timezone,
  peakDays: t.peakDays,
  peakStartHour: t.peakStartHour,
  peakEndHour: t.peakEndHour,
  startedAt: iso(t.startedAtMs),
  endedAt: t.endedAtMs === null ? null : iso(t.endedAtMs),
  source: t.source,
  soFarCents: tableTimeSoFarCents(snapshotOf(t), asOf),
});

/** One line of food or drink as the routes send it (POS3). */
export const tabLineOf = (l: TabLineRow): TabLine => ({
  lineId: l.lineId,
  tabId: l.tabId,
  menuItemId: l.menuItemId,
  name: l.name,
  quantity: l.quantity,
  unitPriceCents: l.unitPriceCents,
  currency: l.currency,
  lineCents: lineCents(l),
  addedAt: iso(l.addedAtMs),
  removedAt: l.removedAtMs === null ? null : iso(l.removedAtMs),
});

/** A tab as every floor and menu reply sends it: its table time so far at `asOf`, and (POS3) the food and drink still on it. */
export const tabOf = (t: FloorTabRow, asOf: number): FloorTab => {
  const lines = t.lines.filter((l) => l.removedAtMs === null);
  return {
    tabId: t.tabId,
    label: t.label,
    currency: t.currency,
    startedAt: iso(t.startedAtMs),
    endedAt: t.endedAtMs === null ? null : iso(t.endedAtMs),
    tableTimes: t.tableTimes.map((x) => tableTimeOf(x, asOf)),
    tableCents: tabTableCents(t.tableTimes.map(snapshotOf), asOf),
    lines: lines.map(tabLineOf),
    itemsCents: orderSubtotalCents(lines),
  };
};

const tableOf = (t: FloorTableRow): FloorTable => ({
  tableId: t.tableId,
  number: t.number,
  name: t.name,
  size: t.size as FloorTableSize,
  status: t.status as FloorTableStatus,
  tableTimeId: t.tableTimeId,
});

const rateOf = (r: FloorRateRow): FloorRate => ({ ...r });

/** By sort order, then label (by code point, so every server sorts alike), then id. */
const byOrder = (a: FloorRate, b: FloorRate) =>
  a.sortOrder - b.sortOrder || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || (a.rateId < b.rateId ? -1 : a.rateId > b.rateId ? 1 : 0);

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** A tab's name, cleaned as 0006 does; a rename to nothing gets change_session's words. */
function tabLabel(label: string | null, renaming: boolean): FloorRefused | string {
  const checked = checkFloorLabel(label, "tab");
  if (checked.ok) return checked.label as string;
  return refused("invalid", renaming && checked.message === "Give the tab a name." ? "A tab needs a name." : checked.message, "label");
}

/** A table's name or a rate's label: the ends trimmed as tidy_label does, at most 40 characters. */
function shortName(raw: string | null | undefined, field: string, required: boolean): FloorRefused | string | null {
  const checked = checkFloorLabel(raw, "table-time");
  const name = checked.ok ? checked.label : typeof raw === "string" ? raw.trim() : null;
  if (name === null) return required ? refused("invalid", "Give the rate a name.", field) : null;
  if ([...name].length > MAX_NAME) return refused("invalid", `A ${field === "label" ? "rate's label" : "table's name"} can be at most ${MAX_NAME} characters.`, field);
  return name;
}

const isRefused = (x: unknown): x is FloorRefused => typeof x === "object" && x !== null && (x as FloorRefused).ok === false;

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

/** GET .../floor: every table with what runs on it, every rate, and the open tabs with their totals at `now`. */
export function readFloor(input: FloorInput): Promise<FloorOutcome<FloorReply> | null> {
  return atFloor(input, "read-floor", async (calls) => {
    const f = await calls.read();
    if (f === null) return refused("not-found", NO_SUCH_VENUE);
    return {
      ok: true,
      reply: {
        venueId: f.venueId,
        currency: f.currency,
        timezone: f.timezone,
        taxRateBp: f.taxRateBp,
        asOf: iso(input.now),
        tables: f.tables.map(tableOf),
        rates: f.rates.map(rateOf).sort(byOrder),
        tabs: f.tabs.map((t) => tabOf(t, input.now)),
      },
    };
  });
}

/** GET .../tabs/:tabId: one tab, open or closed, with all its table time. */
export function readTab(input: FloorInput & { tabId: string | null }): Promise<FloorOutcome<FloorTabReply> | null> {
  return atFloor(input, "read-tab", async (calls) => {
    const t = input.tabId === null ? null : await calls.tab(input.tabId);
    if (t === null) return missing("tabId", "tab");
    return { ok: true, reply: { tab: tabOf(t, input.now), asOf: iso(input.now) } };
  });
}

/** POST .../tables (owner, manager). */
export async function addTable(input: FloorInput & { body: AddTableBody }): Promise<FloorOutcome<FloorTableReply> | null> {
  const name = shortName(input.body.name, "name", false);
  if (isRefused(name)) return name;
  return atFloor(input, "change-tables", async (calls) => {
    const t = await calls.addTable({ number: input.body.number, name, size: input.body.size ?? "9ft", status: input.body.status ?? "available" });
    return { ok: true, reply: { table: tableOf(t) } };
  });
}

/**
 * PATCH .../tables/:tableId (owner, manager): fields left out keep their
 * values. Only the named fields are sent, and 0221 fills the rest from the row
 * as its update finds it, so a change made at the same moment to another field
 * stays (no read first, so nothing read can be out of date).
 */
export async function changeTable(input: FloorInput & { tableId: string | null; body: ChangeTableBody }): Promise<FloorOutcome<FloorTableReply> | null> {
  const { body } = input;
  const name = "name" in body ? shortName(body.name, "name", false) : undefined;
  if (isRefused(name)) return name;
  return atFloor(input, "change-tables", async (calls) => {
    if (input.tableId === null) return missing("tableId", "table");
    const t = await calls.changeTable(input.tableId, {
      ...(body.number === undefined ? {} : { number: body.number }),
      ...(name === undefined ? {} : { name }),
      ...(body.size === undefined ? {} : { size: body.size }),
      ...(body.status === undefined ? {} : { status: body.status }),
    });
    if (t === null) return missing("tableId", "table");
    return { ok: true, reply: { table: tableOf(t) } };
  });
}

/** POST .../rates (owner, manager): in the venue's currency, on unless said otherwise. */
export async function addRate(input: FloorInput & { body: AddRateBody }): Promise<FloorOutcome<FloorRateReply> | null> {
  const label = shortName(input.body.label, "label", true);
  if (isRefused(label)) return label;
  return atFloor(input, "change-rates", async (calls) => {
    const r = await calls.addRate({
      label: label as string,
      hourlyCents: input.body.hourlyCents,
      peakHourlyCents: input.body.peakHourlyCents ?? null,
      active: input.body.active ?? true,
      sortOrder: input.body.sortOrder ?? 0,
    });
    return { ok: true, reply: { rate: rateOf(r) } };
  });
}

/**
 * PATCH .../rates/:rateId (owner, manager): fields left out keep their values,
 * as changeTable, so a price change and a turn-off at the same moment both
 * stay. Table time already started keeps its price.
 */
export async function changeRate(input: FloorInput & { rateId: string | null; body: ChangeRateBody }): Promise<FloorOutcome<FloorRateReply> | null> {
  const { body } = input;
  const label = "label" in body ? shortName(body.label, "label", true) : undefined;
  if (isRefused(label)) return label;
  return atFloor(input, "change-rates", async (calls) => {
    if (input.rateId === null) return missing("rateId", "rate");
    const r = await calls.changeRate(input.rateId, {
      ...(label === undefined ? {} : { label: label as string }),
      ...(body.hourlyCents === undefined ? {} : { hourlyCents: body.hourlyCents }),
      ...("peakHourlyCents" in body ? { peakHourlyCents: body.peakHourlyCents ?? null } : {}),
      ...(body.active === undefined ? {} : { active: body.active }),
      ...(body.sortOrder === undefined ? {} : { sortOrder: body.sortOrder }),
    });
    if (r === null) return missing("rateId", "rate");
    return { ok: true, reply: { rate: rateOf(r) } };
  });
}

/** POST .../table-time: as start_session, at this venue. */
export async function startTableTime(input: FloorInput & { body: StartTableTimeBody }): Promise<FloorOutcome<StartTableTimeReply> | null> {
  const checked = checkFloorLabel(input.body.label, "table-time");
  if (!checked.ok) return refused("invalid", checked.message, "label");
  return atFloor(input, "start-table-time", async (calls) => {
    const s = await calls.start(input.body.tableId.toLowerCase(), input.body.rateId.toLowerCase(), checked.label, input.body.tabId?.toLowerCase() ?? null);
    return { ok: true, reply: { tableTime: tableTimeOf(s.tableTime, input.now), tab: tabOf(s.tab, input.now), asOf: iso(input.now) } };
  });
}

/** POST .../table-time/:tableTimeId/end: as end_session, for table time only; the tab stays open. */
export function endTableTime(input: FloorInput & { tableTimeId: string | null }): Promise<FloorOutcome<EndTableTimeReply> | null> {
  return atFloor(input, "end-table-time", async (calls) => {
    const t = input.tableTimeId === null ? null : await calls.end(input.tableTimeId);
    if (t === null) return missing("tableTimeId", "table time");
    return { ok: true, reply: { tableTime: tableTimeOf(t, input.now), asOf: iso(input.now) } };
  });
}

/** POST .../table-time/:tableTimeId/move: move_session, for table time at this venue. */
export function moveTableTime(input: FloorInput & { tableTimeId: string | null; body: MoveTableTimeBody }): Promise<FloorOutcome<MoveTableTimeReply> | null> {
  return atFloor(input, "move-table-time", async (calls) => {
    const m = input.tableTimeId === null ? null : await calls.move(input.tableTimeId, input.body.tableId.toLowerCase(), input.body.rateId?.toLowerCase() ?? null);
    if (m === null) return missing("tableTimeId", "table time");
    return { ok: true, reply: { ended: tableTimeOf(m.ended, input.now), started: tableTimeOf(m.started, input.now), asOf: iso(input.now) } };
  });
}

/** POST .../tabs: a walk-up tab with a name (start_tab). */
export async function openTab(input: FloorInput & { label: string | null }): Promise<FloorOutcome<FloorTabReply> | null> {
  const label = tabLabel(input.label, false);
  if (isRefused(label)) return label;
  return atFloor(input, "open-tab", async (calls) => ({ ok: true, reply: { tab: tabOf(await calls.openTab(label), input.now), asOf: iso(input.now) } }));
}

/** PATCH .../tabs/:tabId: a new name for an open tab. */
export async function renameTab(input: FloorInput & { tabId: string | null; label: string | null }): Promise<FloorOutcome<FloorTabReply> | null> {
  const label = tabLabel(input.label, true);
  if (isRefused(label)) return label;
  return atFloor(input, "rename-tab", async (calls) => {
    const t = input.tabId === null ? null : await calls.renameTab(input.tabId, label);
    if (t === null) return missing("tabId", "tab");
    return { ok: true, reply: { tab: tabOf(t, input.now), asOf: iso(input.now) } };
  });
}
