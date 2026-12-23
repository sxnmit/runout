// POS2 (tests/pos2-contract.md): start, end and move table time, open and rename a tab.
// One action at a time. Nothing is sent offline and nothing is queued for later. A write
// the server refuses shows the server's words and changes nothing; a write with no answer
// is never sent again by itself: the floor is read again and staff check it first.

import type { FloorTable } from "@runout/api/venue-floor-contract";
import { checkFloorLabel } from "@runout/domain/venue-floor";
import type { ApiCall } from "../api.ts";
import type { FloorClient } from "./client.ts";
import { tableTitle } from "./floor-view.ts";
import { formatCents, venueClock } from "./format.ts";
import type { FloorSnapshot } from "./poller.ts";

export const OFFLINE_NO_ACTIONS = "You're offline. Nothing was sent. Try again when you're back online.";
export const NOT_LOADED = "The floor hasn't loaded yet.";
export const BUSY = "Wait for the last change to finish.";
export const UNSURE = "Couldn't tell if that went through. Check the floor before trying again.";

export type ActionNoteKind = "done" | "refused" | "unsure" | "blocked" | "invalid";
export type ActionResult = { ok: true; note: string } | { ok: false; kind: Exclude<ActionNoteKind, "done">; message: string };
export type ActionState = { busy: boolean; note: string | null; kind: ActionNoteKind | null };

export type FloorActionsDeps = {
  client: FloorClient;
  venueId: string;
  /** The floor poller's snapshot and refresh. */
  floor: { snapshot(): FloorSnapshot; refresh(): Promise<void> };
  onChange?: (state: ActionState) => void;
};

export type FloorActions = {
  state(): ActionState;
  start(input: { tableId: string; rateId: string; label?: string | null; tabId?: string | null }): Promise<ActionResult>;
  end(tableTimeId: string): Promise<ActionResult>;
  move(tableTimeId: string, tableId: string, rateId?: string | null): Promise<ActionResult>;
  openTab(label: string): Promise<ActionResult>;
  renameTab(tabId: string, label: string): Promise<ActionResult>;
};

/** Notes after a success, in these words. */
export const notes = {
  started: (table: string) => `Started ${table}.`,
  ended: (table: string, amount: string) => `Stopped ${table} at ${amount}.`,
  moved: (to: string) => `Moved to ${to}.`,
  opened: (label: string) => `Tab opened: ${label}.`,
  renamed: (label: string) => `Tab renamed: ${label}.`,
};

/** Whether a floor is on screen that actions may work from. */
const floorShown = (snapshot: FloorSnapshot) => snapshot.received !== null && (snapshot.load === "ready" || snapshot.load === "error");

/** Whether action buttons are on: online, a floor shown (load ready, or error with the floor kept), nothing pending. */
export function canAct(snapshot: FloorSnapshot, busy: boolean): boolean {
  return !busy && snapshot.online && floorShown(snapshot);
}

/** "Offline, last updated 9:42 PM" (venue clock) while offline with a floor; "Offline. The floor hasn't loaded yet." with none; null online. */
export function freshnessLine(snapshot: FloorSnapshot, hour12: boolean): string | null {
  if (snapshot.online) return null;
  const shown = snapshot.received;
  if (!shown) return "Offline. The floor hasn't loaded yet.";
  // The server's clock at its last answer, on the venue's clock.
  return `Offline, last updated ${venueClock(Date.parse(shown.reply.asOf), shown.reply.timezone, hour12)}`;
}

/** Answers that may or may not have reached the server: never sent again, the floor is read instead. */
const NO_ANSWER = new Set(["offline", "timeout", "bad-reply", "cancelled"]);

export function createFloorActions(deps: FloorActionsDeps): FloorActions {
  const { client, venueId, floor } = deps;
  let state: ActionState = { busy: false, note: null, kind: null };
  const set = (next: ActionState) => {
    state = next;
    deps.onChange?.(state);
  };

  const titleOf = (tableId: string | undefined) => {
    const table: FloorTable | undefined = floor.snapshot().received?.reply.tables.find((t) => t.tableId === tableId);
    return table ? tableTitle(table) : "the table";
  };

  const fail = (kind: Exclude<ActionNoteKind, "done">, message: string): ActionResult => ({ ok: false, kind, message });

  /** The checks every action makes first, in order. Null when it may go ahead. */
  function blocked(): ActionResult | null {
    const snapshot = floor.snapshot();
    if (!snapshot.online) return fail("blocked", OFFLINE_NO_ACTIONS);
    if (!floorShown(snapshot)) return fail("blocked", NOT_LOADED);
    return null;
  }

  async function run<T>(check: () => ActionResult | null, send: () => Promise<ApiCall<T>>, noteOf: (data: T) => string): Promise<ActionResult> {
    // A second tap while one runs: nothing is sent and the pending one's state stays.
    if (state.busy) return fail("blocked", BUSY);
    const stop = blocked() ?? check();
    if (stop) {
      if (!stop.ok) set({ busy: false, note: stop.message, kind: stop.kind });
      return stop;
    }
    set({ busy: true, note: null, kind: null });
    let result: ActionResult;
    try {
      const answer = await send();
      if (answer.ok) {
        let note: string;
        try {
          note = noteOf(answer.data);
        } catch {
          // A 2xx whose reply we can't read for the note still went through.
          note = "Done.";
        }
        result = { ok: true, note };
        await floor.refresh();
      } else if (NO_ANSWER.has(answer.code)) {
        result = fail("unsure", UNSURE);
        await floor.refresh();
      } else if (answer.code === "not-signed-in" || answer.code === "no-server") {
        result = fail("blocked", answer.message);
      } else {
        // The server said no: its own words, and nothing on screen changes until the next poll.
        result = fail("refused", answer.message);
      }
    } catch {
      result = fail("unsure", UNSURE);
    }
    set({ busy: false, note: result.ok ? result.note : result.message, kind: result.ok ? "done" : result.kind });
    return result;
  }

  return {
    state: () => state,
    start(input) {
      const checked = checkFloorLabel(input.label, "table-time");
      return run(
        () => (checked.ok ? null : fail("invalid", checked.message)),
        () =>
          client.startTableTime(venueId, {
            tableId: input.tableId,
            rateId: input.rateId,
            ...(checked.ok && checked.label !== null ? { label: checked.label } : {}),
            ...(input.tabId ? { tabId: input.tabId } : {}),
          }),
        (data) => notes.started(titleOf(data.tableTime?.tableId ?? input.tableId)),
      );
    },
    end(tableTimeId) {
      return run(
        () => null,
        () => client.endTableTime(venueId, tableTimeId),
        (data) => notes.ended(titleOf(data.tableTime.tableId), formatCents(data.tableTime.soFarCents, data.tableTime.currency)),
      );
    },
    move(tableTimeId, tableId, rateId) {
      return run(
        () => null,
        () => client.moveTableTime(venueId, tableTimeId, rateId ? { tableId, rateId } : { tableId }),
        (data) => notes.moved(titleOf(data.started?.tableId ?? tableId)),
      );
    },
    openTab(label) {
      const checked = checkFloorLabel(label, "tab");
      return run(
        () => (checked.ok ? null : fail("invalid", checked.message)),
        () => client.openTab(venueId, checked.ok ? (checked.label ?? "") : ""),
        (data) => notes.opened(data.tab.label),
      );
    },
    renameTab(tabId, label) {
      const checked = checkFloorLabel(label, "tab");
      return run(
        () => (checked.ok ? null : fail("invalid", checked.message)),
        () => client.renameTab(venueId, tabId, checked.ok ? (checked.label ?? "") : ""),
        (data) => notes.renamed(data.tab.label),
      );
    },
  };
}
