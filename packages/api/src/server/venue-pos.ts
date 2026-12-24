// The cash checkout and receipts through the server (POS4, issues #56 and #57
// on the server path). The caller is a verified user id (staff-token.ts);
// what they may do is posRefusal in @runout/domain/venue-pos, asked with
// their role read in the same transaction as the step
// (packages/db/src/venue-pos-store.ts), before anything else is read. The
// total is only ever @runout/domain/venue-pos's tabCheckoutTotals over the
// tab as 0223's server_checkout_begin locked it (its clock stopped); the
// screen's expected total is compared with it to the cent. 0223's functions
// check the amounts again under the tab's lock, and their words (the
// domain's) come back as the answer. No HTTP here (venue-pos-handle.ts) and
// no SQL.
//
// The order of the checks, as the contract gives it: the key (a replay, or a
// key used for something else), then the tab's state (paid, closed), then
// the amounts (stale). The key is read before the tab is locked, so a replay
// writes and waits on nothing, and again once it is locked, so a retry that
// raced its first try is answered with the first try's payment.

import { NO_SUCH_VENUE, tableTimeSoFarCents, VENUE_ARCHIVED } from "@runout/domain/venue-floor";
import { isVenueRole } from "@runout/domain/venue-access";
import { lineCents, TAB_CLOSED } from "@runout/domain/venue-menu";
import { IDEMPOTENCY_KEY_USED, ledgerEntries, posRefusal, STALE_TOTAL, TAB_PAID, tabCheckoutTotals, TENDERED_SHORT, type PosAction } from "@runout/domain/venue-pos";
import type { PaymentRow, PosCalls, PosKeyRow, Store } from "@runout/db/server";
import type { CheckoutAnswer, CheckoutBody, Receipt, ReceiptReply } from "../venue-pos-contract.ts";
import { codeOf } from "./http.ts";
import { snapshotOf } from "./venue-floor.ts";

export type PosRefused = { ok: false; code: "not-found" | "forbidden" | "invalid" | "conflict"; message: string; field?: string };
export type PosOutcome<T> = { ok: true; reply: T } | PosRefused;

/** Who is asking, where, and the server's clock (milliseconds). */
export type PosInput = { store: Store; venueId: string | null; userId: string; now: number };

const RAISED = "P0001"; // 0223's `raise exception` in the domain's words
const NO_ROW = "P0002"; // 0223's "no such tab at this venue"
const NO_RIGHT = "42501"; // 0223's own role check: a role changed between the read and the step

/** 0223's words for a clock still running when the payment is written: begin stops it first, so only a changed rule gets here. */
const STILL_RUNNING = "Table time is still running on this tab. Start the checkout again.";

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : "");
const refused = (code: PosRefused["code"], message: string, field?: string): PosRefused => ({ ok: false, code, message, ...(field ? { field } : {}) });
const missing = (field: string, what: string) => refused("not-found", `There is no such ${what} at this venue.`, field);

/** A database refusal as an answer, or null when it is not one of ours (then it is a server error). */
function answerOf(e: unknown): PosRefused | null {
  const code = codeOf(e);
  if (code === NO_RIGHT) return refused("not-found", NO_SUCH_VENUE);
  const message = messageOf(e);
  if (code === NO_ROW) return message === "No such tab at this venue." ? missing("tabId", "tab") : null;
  if (code !== RAISED) return null;
  // 0224: the venue was archived while this checkout ran. A clear refusal, not a server error.
  if (message === VENUE_ARCHIVED) return refused("conflict", message);
  if (message === TAB_PAID || message === TAB_CLOSED) return refused("conflict", message);
  if (message === IDEMPOTENCY_KEY_USED) return refused("conflict", message, "idempotencyKey");
  if (message === STILL_RUNNING) return refused("conflict", STALE_TOTAL, "expectTotalCents");
  if (message === TENDERED_SHORT) return refused("invalid", message, "tenderedCents");
  return null;
}

/**
 * One step at the venue's checkout: refused for the caller's role first (no
 * role, or no such venue, is NO_SUCH_VENUE), then `fn` with the calls; 0223's
 * refusals become answers. Null: this store has no checkout part (use-legacy).
 */
async function atPos<T>(input: PosInput, action: PosAction, fn: (calls: PosCalls) => Promise<PosOutcome<T>>): Promise<PosOutcome<T> | null> {
  const { store, venueId, userId } = input;
  if (!store.pos) return null;
  if (venueId === null) return refused("not-found", NO_SUCH_VENUE);
  const byRole = (role: string | null): PosRefused | undefined => {
    const no = posRefusal(isVenueRole(role) ? role : null, action);
    return no === null ? undefined : refused(no.code, no.message);
  };
  try {
    return await store.pos.atPos(venueId, userId, byRole, fn);
  } catch (e) {
    const answer = answerOf(e);
    if (answer) return answer;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();

/** A receipt from what 0223 wrote: the ledger's amounts, the tab's table time and lines as they were when it closed. */
export function receiptOf(p: PaymentRow): Receipt {
  const subtotalCents = p.tableCents + p.itemsCents;
  return {
    paymentId: p.paymentId,
    venueId: p.venueId,
    venueName: p.venueName,
    timezone: p.timezone,
    tabId: p.tabId,
    tabLabel: p.tabLabel,
    // POS4 writes cash payments that went through, and nothing else.
    method: p.method as Receipt["method"],
    status: p.status as Receipt["status"],
    currency: p.currency,
    tableTimes: p.tableTimes.map((t) => ({
      tableTimeId: t.tableTimeId,
      tableId: t.tableId,
      label: t.label,
      hourlyCents: t.hourlyCents,
      peakHourlyCents: t.peakHourlyCents,
      startedAt: iso(t.startedAtMs),
      endedAt: iso(t.endedAtMs ?? p.paidAtMs),
      cents: tableTimeSoFarCents(snapshotOf(t), p.paidAtMs),
    })),
    lines: p.lines.map((l) => ({ lineId: l.lineId, name: l.name, quantity: l.quantity, unitPriceCents: l.unitPriceCents, lineCents: lineCents(l) })),
    tableCents: p.tableCents,
    itemsCents: p.itemsCents,
    subtotalCents,
    taxRateBp: p.taxRateBp,
    taxCents: p.taxCents,
    tipCents: p.tipCents,
    roundingCents: p.roundingCents,
    totalCents: p.totalCents,
    tenderedCents: p.tenderedCents ?? p.totalCents,
    changeCents: p.changeCents ?? 0,
    paidAt: iso(p.paidAtMs),
    businessDay: p.businessDay,
  };
}

/**
 * What a key already did, answered again (replayed) when this request is the
 * same checkout, or IDEMPOTENCY_KEY_USED when it is any other: another tab,
 * method, tip, expected total or cash handed over.
 */
async function replayOf(calls: PosCalls, done: PosKeyRow, tabId: string, body: CheckoutBody): Promise<PosOutcome<CheckoutAnswer>> {
  const used = refused("conflict", IDEMPOTENCY_KEY_USED, "idempotencyKey");
  if (done.tabId !== tabId) return used;
  if (done.kind === "empty-close") {
    if (body.expectTotalCents !== 0 || body.tipCents !== 0) return used;
    return { ok: true, reply: { receipt: null, closed: { tabId: done.tabId, tabLabel: done.tabLabel, closedAt: done.closedAt }, replayed: true } };
  }
  const same =
    done.method === body.method &&
    done.status === "succeeded" &&
    done.tipCents === body.tipCents &&
    done.totalCents === body.expectTotalCents &&
    done.tenderedCents === body.tenderedCents;
  if (!same) return used;
  const paid = await calls.receipt(done.paymentId);
  if (paid === null) return used;
  return { ok: true, reply: { receipt: receiptOf(paid), replayed: true } };
}

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

/**
 * POST .../tabs/:tabId/checkout (any staff): take cash and close the tab, or
 * close a $0 tab with no payment. Answers the receipt (or the close), or a
 * refusal; a stale total commits the stopped clock and nothing else.
 */
export function checkoutTab(input: PosInput & { tabId: string | null; body: CheckoutBody }): Promise<PosOutcome<CheckoutAnswer> | null> {
  const { body } = input;
  return atPos(input, "checkout", async (calls) => {
    if (input.tabId === null) return missing("tabId", "tab");
    const tabId = input.tabId;
    const key = body.idempotencyKey;
    const before = await calls.byKey(key);
    if (before) return replayOf(calls, before, tabId, body);
    const tab = await calls.begin(tabId);
    // Again under the tab's lock: a try of the same checkout may have finished while this one waited.
    const after = await calls.byKey(key);
    if (after) return replayOf(calls, after, tabId, body);
    if (tab.paymentId !== null) return refused("conflict", TAB_PAID);
    if (tab.endedAtMs !== null) return refused("conflict", TAB_CLOSED);
    const totals = tabCheckoutTotals({
      tab: { tableTimes: tab.tableTimes.map(snapshotOf), lines: tab.lines },
      taxRateBp: tab.taxRateBp,
      tipCents: body.tipCents,
      asOfMs: input.now,
      method: body.method,
      currency: tab.venueCurrency,
    });
    // A $0 tab (nothing billed, nothing on it, no tip) closes with no payment.
    if (totals.subtotalCents + totals.tipCents === 0) {
      if (body.expectTotalCents !== 0) return refused("conflict", STALE_TOTAL, "expectTotalCents");
      const closed = await calls.closeEmpty(tabId, key);
      return { ok: true, reply: { receipt: null, closed, replayed: false } };
    }
    if (body.expectTotalCents !== totals.totalCents) return refused("conflict", STALE_TOTAL, "expectTotalCents");
    // The split the ledger writes: throws (a server error, nothing written) on totals that don't add up.
    ledgerEntries(totals);
    const paid = await calls.cash(tabId, key, {
      tipCents: totals.tipCents,
      tableCents: totals.tableCents,
      itemsCents: totals.itemsCents,
      taxCents: totals.taxCents,
      roundingCents: totals.roundingCents,
      totalCents: totals.totalCents,
      tenderedCents: body.tenderedCents,
    });
    return { ok: true, reply: { receipt: receiptOf(paid), replayed: false } };
  });
}

/** GET .../payments/:paymentId (any staff): a receipt as it was written. */
export function readReceipt(input: PosInput & { paymentId: string | null }): Promise<PosOutcome<ReceiptReply> | null> {
  return atPos(input, "read-payment", async (calls) => {
    if (input.paymentId === null) return missing("paymentId", "payment");
    const paid = await calls.receipt(input.paymentId);
    if (paid === null) return missing("paymentId", "payment");
    return { ok: true, reply: { receipt: receiptOf(paid) } };
  });
}
