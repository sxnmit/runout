// POS3-4 phone (tests/pos34-contract.md): put items on a tab, change a line's quantity, void a
// line with a reason. One action at a time. Nothing is sent offline and nothing is queued.
// A refusal shows the server's words and changes nothing; a write with no answer is never sent
// again by itself (POS3's adds take no idempotency key): the floor is read again instead.

import type { FloorTab } from "@runout/api/venue-floor-contract";
import type { TabLineReply } from "@runout/api/venue-menu-contract";
import { checkVoidReason, MAX_LINE_QUANTITY } from "@runout/domain/venue-menu";
import type { ApiCall } from "../api.ts";
import { BUSY, NOT_LOADED, OFFLINE_NO_ACTIONS, UNSURE } from "./actions.ts";
import { isVenueClosed, VENUE_CLOSED } from "./closed.ts";
import type { PosClient } from "./pos-client.ts";
import type { FloorSnapshot } from "./poller.ts";

/** A quantity that isn't a whole number from 1 to MAX_LINE_QUANTITY. Nothing is sent. */
export const QUANTITY_RANGE = "A line holds 1 to 99. To take it off the tab, void it.";

export type OrderNoteKind = "done" | "refused" | "unsure" | "blocked" | "invalid" | "closed";
export type OrderResult = { ok: true; note: string } | { ok: false; kind: Exclude<OrderNoteKind, "done">; message: string };
export type OrderState = { busy: boolean; note: string | null; kind: OrderNoteKind | null };

/** Notes after a success, in these words (item names only; never a void's reason or a tab's name). */
export const orderNotes = {
  added: (name: string, quantity: number) => (quantity === 1 ? `Added ${name}.` : `Added ${name} x${quantity}.`),
  changed: (name: string, quantity: number) => `${name} is now x${quantity}.`,
  voided: (name: string) => `Took ${name} off the tab.`,
};

export type OrderActionsDeps = {
  client: PosClient;
  venueId: string;
  tabId: string;
  /** The floor poller's snapshot and refresh (lib/venue/use-floor.ts). */
  floor: { snapshot(): FloorSnapshot; refresh(): Promise<void> };
  /** The tab as the server sent it with a success, so the screen shows it at once. */
  onTab?: (tab: FloorTab, asOf: string) => void;
  onChange?: (state: OrderState) => void;
};

export type OrderActions = {
  state(): OrderState;
  /** Quantity 1 when left out. */
  add(menuItemId: string, quantity?: number): Promise<OrderResult>;
  change(lineId: string, quantity: number): Promise<OrderResult>;
  voidLine(lineId: string, reason: string): Promise<OrderResult>;
};

/** Answers that may or may not have reached the server: never sent again, the floor is read instead. */
const NO_ANSWER = new Set(["offline", "timeout", "bad-reply", "cancelled"]);

/** Whether a floor is on screen that actions may work from (as POS2's actions.ts). */
const floorShown = (snapshot: FloorSnapshot) => snapshot.received !== null && (snapshot.load === "ready" || snapshot.load === "error");

const quantityOk = (q: number) => Number.isInteger(q) && q >= 1 && q <= MAX_LINE_QUANTITY;

export function createOrderActions(deps: OrderActionsDeps): OrderActions {
  const { client, venueId, tabId, floor } = deps;
  let state: OrderState = { busy: false, note: null, kind: null };
  const set = (next: OrderState) => {
    state = next;
    deps.onChange?.(state);
  };
  const fail = (kind: Exclude<OrderNoteKind, "done">, message: string): OrderResult => ({ ok: false, kind, message });

  async function run(check: () => OrderResult | null, send: () => Promise<ApiCall<TabLineReply>>, noteOf: (data: TabLineReply) => string): Promise<OrderResult> {
    // A second tap while one runs: nothing is sent and the pending one's state stays.
    if (state.busy) return fail("blocked", BUSY);
    const snapshot = floor.snapshot();
    const stop = !snapshot.online ? fail("blocked", OFFLINE_NO_ACTIONS) : !floorShown(snapshot) ? fail("blocked", NOT_LOADED) : check();
    if (stop) {
      if (!stop.ok) set({ busy: false, note: stop.message, kind: stop.kind });
      return stop;
    }
    set({ busy: true, note: null, kind: null });
    let result: OrderResult;
    try {
      const answer = await send();
      if (answer.ok) {
        let note: string;
        try {
          note = noteOf(answer.data);
          deps.onTab?.(answer.data.tab, answer.data.asOf);
        } catch {
          // A 2xx whose reply we can't read for the note still went through.
          note = "Done.";
        }
        result = { ok: true, note };
        await floor.refresh();
      } else if (NO_ANSWER.has(answer.code)) {
        result = fail("unsure", UNSURE);
        await floor.refresh();
      } else if (answer.code === "not-signed-in" || answer.code === "no-server" || answer.code === "use-legacy") {
        result = fail("blocked", answer.message);
      } else if (isVenueClosed(answer)) {
        // Archived, or this account was taken off the staff: the floor read clears the screen.
        result = fail("closed", VENUE_CLOSED);
        await floor.refresh();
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

  const badQuantity = (q: number) => (quantityOk(q) ? null : fail("invalid", QUANTITY_RANGE));

  return {
    state: () => state,
    add(menuItemId, quantity = 1) {
      return run(
        () => badQuantity(quantity),
        () => client.addLine(venueId, tabId, menuItemId, quantity > 1 ? quantity : undefined),
        (data) => orderNotes.added(data.line.name, data.line.quantity),
      );
    },
    change(lineId, quantity) {
      return run(
        () => badQuantity(quantity),
        () => client.changeLine(venueId, tabId, lineId, quantity),
        (data) => orderNotes.changed(data.line.name, data.line.quantity),
      );
    },
    voidLine(lineId, reason) {
      const checked = checkVoidReason(reason);
      return run(
        () => (checked.ok ? null : fail("invalid", checked.message)),
        () => client.voidLine(venueId, tabId, lineId, checked.ok ? (checked.label ?? "") : ""),
        // The item's name only: the reason never goes into a note.
        (data) => orderNotes.voided(data.line.name),
      );
    },
  };
}
