// The cash checkout and receipt routes' contract (POS4, /tmp/team/pos-slices.md;
// issues #56 and #57 on the server path): the reply shapes the server
// (server/venue-pos-handle.ts) sends and the phone's checkout and receipt
// screens read. Written test-first by the Team C Tester; the tests are
// packages/api/tests/venue-pos-*.test.ts, packages/db/tests/venue-ledger-server.test.ts
// and packages/domain/tests/venue-pos.test.ts. Errors use contract.ts's codes
// and shape. Signed in, venue staff only (owner, manager or staff, all alike):
//
//   POST /api/v1/venues/:venueId/tabs/:tabId/checkout   { method: "cash", tipCents, expectTotalCents, tenderedCents, idempotencyKey } take cash and close the tab
//   GET  /api/v1/venues/:venueId/payments/:paymentId    the receipt
//
// Cash only. No card code and no Stripe in this slice: method "card" is a 400
// until POS5 adds it (POS5's card routes reuse this handler and the tables).
//
// Answers (as the tests read them):
//   401 not-signed-in; 404 not-found with no `fields` for a venue the caller is
//   not on the staff of (or that does not exist: the same answer,
//   NO_SUCH_VENUE); 400 invalid (strict bodies: an unknown key such as an
//   amount, a currency, a venue or a who-took-it is refused; method other than
//   "cash"; tipCents not a whole number from 0 to MAX_TIP_CENTS;
//   expectTotalCents not a whole number of cents, 0 or more; tenderedCents
//   not a whole number of cents, or less than expectTotalCents; idempotencyKey
//   not 8 to 64 of A-Z a-z 0-9 - _), naming the field; 415 with no JSON body;
//   413 over 2 KB; 404 not-found with `fields[0].path` naming tabId or
//   paymentId when the venue has no such row (a table time's id is not a tab;
//   another venue's payment is not this venue's); 409 conflict when the rules
//   say no as things stand: STALE_TOTAL (field expectTotalCents), TAB_PAID,
//   TAB_CLOSED (@runout/domain/venue-menu: a tab closed by the old path with no
//   payment), IDEMPOTENCY_KEY_USED (field idempotencyKey), VENUE_ARCHIVED
//   (@runout/domain/venue-floor: 0224 archived the venue while the step ran;
//   later calls are not-found, since its staff are gone); 503 use-legacy
//   without the server's database, limits secret or sign-in keys, or a store
//   without its checkout part (Store.pos, as POS1's Store.floor). Every answer
//   carries no-store. Checkout and receipt requests count in the floor's own
//   per-user counter (floor:<user>, FLOOR_ACTIONS_PER_MINUTE), as the menu
//   routes do: the same counter phone sends them all.
//
// The rules (each one has a test):
//   - Totals only from @runout/domain/venue-pos's tabCheckoutTotals, which is
//     @runout/domain/venue's checkoutTotals over tabTableCents and
//     orderSubtotalCents: tax on table time plus items at the venue's
//     tax_rate_bp, never on the tip, rounded once on the whole subtotal. The
//     payment's amount is totalCents; nothing else is ever charged.
//   - Cash rounding (decisions.md, Dec 24, medium, Sunny informed): a cash
//     total is rounded once, on the final total with the tip in it, to the
//     nearest 5 cents (cashRoundingCents: ends in 1 or 2 down, 3 or 4 up, 5
//     none; 6 or 7 down, 8 or 9 up). The rounding is its own signed ledger
//     row (kind rounding, -2 to +2) and roundingCents on the receipt, so the
//     rows still add up to the payment. Card (POS5) stays exact. The screen
//     shows and sends the rounded cash total as expectTotalCents; the exact
//     total is stale for cash. Only a CAD venue's cash is rounded (Q8
//     below, answered): USD still has the penny, so its cash stays exact.
//   - Tendered and change (decisions.md, Dec 24, small): a cash checkout sends
//     the cash handed over, tenderedCents, at least the expected total (400
//     naming tenderedCents otherwise; the database refuses it too, with
//     TENDERED_SHORT). The payment stores tendered_cents and change_cents
//     (tendered less the cash total); the receipt shows both.
//   - A $0 tab (decisions.md, Dec 24, small): a tab that comes to nothing
//     before rounding (no table time billed, no lines, no tip) is closed with
//     no payment and no ledger row: the checkout (expectTotalCents 0,
//     tenderedCents 0) answers EmptyCloseReply (receipt null), and the close
//     is logged in venue.empty_tab_closes with who, when and the key. Its key
//     replays like a payment's. The tab is then closed for good (TAB_CLOSED to
//     a later checkout or line). A tab whose cash total only rounds to $0 (a
//     cent or two owed) is not a $0 tab: it is a payment of 0 with its rows.
//   - The old close path (the venue app's direct update) keeps working
//     exactly as today until the web moves to the server (decisions.md, Dec
//     24, small); a tab it closed is TAB_CLOSED to checkout.
//   - Stale screen: the server works the total out itself and refuses with 409
//     STALE_TOTAL when expectTotalCents differs by even a cent. Nothing is
//     paid or written for the payment; the phone reads GET .../tabs/:tabId
//     again (tableCents and itemsCents, the floor's taxRateBp) and asks again.
//   - Closing ends any table time still running on the tab first, at the
//     database's clock, in 0006's lock order (tab, then its table time), so
//     no clock runs on a paid bill. Assumed (medium, Q1): that step stands
//     even when the payment is then refused as stale, so the total the phone
//     reads next no longer moves and a second try goes through. With no table
//     time running, a refused checkout writes nothing at all.
//   - A paid tab is closed for good: no line goes on or comes off it (409
//     TAB_CLOSED from the menu routes), no table time starts on it, it can't
//     be renamed (0006's words), and a second checkout is 409 TAB_PAID. One
//     open or succeeded payment per tab (a partial unique index is the
//     backstop), so two staff closing the same tab at once record one
//     payment: one gets it, the other TAB_PAID (or, with the same key, the
//     same payment).
//   - Idempotency (small decision, documented here): the key is the
//     screen's, the same on every retry of one checkout. Unique per venue
//     (across payments and $0 closes), so one venue's keys say nothing about
//     another's. The same key again for the same tab, method, tip, expected
//     total and tendered amount answers 200 with the first payment's receipt
//     (or the first $0 close) and replayed true, and writes nothing (no
//     payment, no ledger row, no log row, the tab's close time unchanged).
//     The same key with any of those different is 409 IDEMPOTENCY_KEY_USED. A
//     refused checkout (stale, paid, closed, short) keeps no key, so the
//     screen can retry with the same one.
//     The same key twice at once: both answer the one payment.
//   - The ledger: one venue.ledger_entries row per kind with an amount,
//     table_time, item, tax, tip and rounding (ledgerEntries; zeros left
//     out), adding up to the payment's amount exactly, each in the venue's currency, each
//     with its business day stored (businessDayOf on the venue's time zone
//     and day_cutoff_hour at the payment's time, so 02:30 lands on the night
//     before; a later change of the venue's cutoff moves nothing written).
//     Append only: no update, delete or truncate by anyone, the table's owner
//     included (a trigger refuses with LEDGER_APPEND_ONLY); a correction is a
//     new row (POS8). A payment that went through can't be changed or
//     deleted (PAYMENT_LOCKED).
//   - Money is whole cents plus the venue's currency on every row: the
//     payment and every ledger entry carry the venue's currency, never
//     another (a check is the backstop).
//   - Who: any staff of the venue (owner, manager or staff) takes cash and
//     reads any of the venue's receipts. Who took it is stored
//     (created_by), never in a reply or the request log.
//   - The receipt is read from what was written (the payment, its ledger
//     rows, the tab's table time and its lines as they were when it closed),
//     never worked out again, so a later price, tax rate or cutoff change
//     changes no receipt. Its time is the database's clock (ISO); the phone
//     shows it in the venue's time zone, which the receipt carries.
//   - The request log holds the method, the route pattern, the status, the
//     time, the request id and the venue id; never a token, a user id, a tab
//     or payment id, a key or an amount.
//
// Data (0223_venue_ledger.sql, server path only: nothing for anon,
// authenticated or runout_server in the venue schema; everything through
// public.server_checkout_begin, public.server_checkout_cash,
// public.server_checkout_close_empty, public.server_payment_by_key and
// public.server_payment_receipt, security
// definer, search_path '', runout_server only, each checking the caller's role
// with venue.server_require_role; 0223 replaces no 0221 or 0222 function):
//   venue.payments        id, venue_id, tab_id ((tab_id, venue_id) -> a tab of
//                         that venue: a session with no table), method ('cash'
//                         or 'card'), status ('pending', 'succeeded', 'failed',
//                         'cancelled'), amount_cents (0 or more), currency
//                         (the venue's), tax_rate_bp (the venue's at checkout),
//                         stripe_payment_intent_id (null, unique when set),
//                         idempotency_key (unique per venue), tendered_cents and
//                         change_cents (cash: both set, tendered at least the
//                         amount, change = tendered - amount; card: both null),
//                         created_by (null, on delete set null), created_at
//                         (default now()), succeeded_at (null until it
//                         succeeds). At most one pending or succeeded payment
//                         per tab (partial unique index).
//   venue.ledger_entries  id, venue_id, payment_id ((payment_id, venue_id) -> a
//                         payment of that venue), tab_id, business_day (date,
//                         stored), kind (LEDGER_KINDS), amount_cents (signed:
//                         a refund is negative), currency (the venue's),
//                         created_at (default now()). Append only. rounding
//                         rows only on cash payments, -2 to +2.
//   venue.empty_tab_closes  id, venue_id, tab_id (unique; (tab_id, venue_id)
//                         -> a tab of that venue), idempotency_key (unique per
//                         venue), closed_by (null, on delete set null),
//                         closed_at (default now(), the tab's ended_at): the
//                         log of $0 tabs closed with no payment.
//   venue.business_day_of(timestamptz, text, integer) returns date: the
//   business day an instant belongs to in a time zone with a cutoff hour,
//   exactly as @runout/domain/venue's businessDayOf (owner only; called
//   inside 0223's functions).
//   All three tables: row level security on, no policy.
//   The functions:
//     server_checkout_begin(p_venue, p_user, p_tab)   any staff: lock the tab (for no key update), end its running table time, and answer it as checkout reads it (table time, lines, the venue's tax rate, currency and time zone, and its payment if paid); P0002 'No such tab at this venue.' for a tab the venue doesn't have
//     server_checkout_cash(p_venue, p_user, p_tab, p_key, p_tip_cents, p_table_cents, p_items_cents, p_tax_cents, p_rounding_cents, p_total_cents, p_tendered_cents)
//                                                     any staff: the payment, its ledger rows and the tab's close in one step; refuses (P0001, the domain's words) a paid tab (TAB_PAID), a closed one (TAB_CLOSED), a used key (IDEMPOTENCY_KEY_USED), tendered below the total (TENDERED_SHORT), amounts that don't add up (items not the lines on the tab, tax not taxCents of the subtotal at the venue's rate, rounding not the cash rounding of table + items + tax + tip, total not their sum, anything negative but the rounding), a tab that comes to $0 before rounding (that is server_checkout_close_empty's), and a tab with table time still running (its cents can't be in p_table_cents: begin comes first); answers the receipt
//     server_checkout_close_empty(p_venue, p_user, p_tab, p_key)
//                                                     any staff: close a $0 tab (no table time billed, no lines) with no payment, logged in venue.empty_tab_closes; refuses, in this order, a used key (IDEMPOTENCY_KEY_USED, a payment's or a close's), a paid tab (TAB_PAID), a closed one (TAB_CLOSED), running table time (begin comes first), then a tab with anything owed; answers { tabId, tabLabel, closedAt }
//   Both checkout functions check in that order too: the key, the tab's state, then the amounts (so a paid tab is TAB_PAID whatever the amounts say).
//     server_payment_by_key(p_venue, p_user, p_key)   any staff: what this venue did under that key: a payment (paymentId, tabId, method, tipCents, totalCents, tenderedCents), a $0 close (paymentId null, tabId, closedAt), or null
//     server_payment_receipt(p_venue, p_user, p_payment)  any staff: the receipt, or null for a payment the venue doesn't have
//   The store runs a checkout as: server_payment_by_key (a replay answers
//   there); then, in one transaction, server_checkout_begin, the totals in
//   TypeScript, and server_checkout_cash only when expectTotalCents matches
//   the cash total (a stale answer commits the ended table time and nothing
//   else), or server_checkout_close_empty when the tab comes to $0 and
//   expectTotalCents is 0.
//   Lock order, as 0006 and 0222: venue > table > rate > tab > order line >
//   menu item > table time. A checkout takes the tab (for no key update, so a
//   line add, a void, an edit or a start on the tab waits, then is refused),
//   then its table time.
// CI: add packages/api/tests/venue-pos-postgres.test.ts and
// venue-pos-races.test.ts to ci.yml's races job (and qa-local's RACE_FILES), as POS3 did.
//
// Not in this slice (POS4's screens, for a later slice of their own):
//   phone app/venue/[venueId]/tab/[tabId]/checkout.tsx: table time, items, tax and total (tabCheckoutTotals on the floor's tab), tip picker, Cash button (Card disabled until POS6), the stale answer re-reads the tab
//   phone app/venue/[venueId]/tab/[tabId]/receipt/[paymentId].tsx: venue name, lines, tax, tip, total, method, time in the venue's zone, share sheet (expo-sharing)
//   phone POS2's tab screen: its Close tab button opens checkout.tsx
//   web  none in POS4 (apps/venue's Revenue page is POS9)
//
// Questions for the lead (money rules the domain doesn't have; none is a test):
//   Q1 Running table time and the stale check (assumed, medium): a checkout
//      stops the clock first and keeps it stopped even when it then refuses
//      the payment as stale. Otherwise a running clock moves the total every
//      few seconds and the check could refuse every try. OK, or should the
//      phone stop the clock itself (POS1's end route) before it shows a total?
//      Answered (decisions.md, Dec 24): keep this assumption, documented.
//   Q2 Cash rounding: answered (Dec 24): nearest 5 cents, once, on the final
//      cash total, its own ledger row; card exact. See the rules above.
//   Q3 Change: answered (Dec 24): tenderedCents in, tendered and change
//      stored and on the receipt.
//   Q4 Tips: answered (Dec 24): a fixed amount only, never taxed; percentage
//      presets later. A cash tip is in the cash total and its rounding.
//   Q5 A $0 tab: answered (Dec 24): closed with no payment, logged.
//   Q6 The old close path: answered (Dec 24): it keeps working as today
//      until the web moves to the server.
//   Q7 Refunds, discounts and comps, split bills (several payments for one
//      tab), separate food and drink tax: not built (POS8, POS6, S-2); on the
//      Waiting page.
//   Q8 (new, for the lead) Cash rounding by currency: the rule rounds every
//      cash total, so a USD venue's cash is rounded too, though the US still
//      has pennies. Round only CAD (and other penniless currencies), or
//      every venue? No test depends on it yet (Elsewhere's USD totals are
//      already on 5 cents). Answered (decisions.md, Dec 24): CAD only
//      (@runout/domain/venue-pos's roundsCash; 0223 checks the same).

import { z } from "zod";

/** Postgres's integer. */
const INT_MAX = 2_147_483_647;

/** POST .../tabs/:tabId/checkout: cash only in POS4. Strict: the amount is the server's, never the caller's. */
export const CheckoutBody = z
  .strictObject({
    method: z.literal("cash"),
    /** MAX_TIP_CENTS in @runout/domain/venue-pos. A fixed amount, never taxed. */
    tipCents: z.number().int().min(0).max(100_000),
    /** The cash total the screen showed (rounded to 5 cents): refused with STALE_TOTAL unless it is the server's to the cent. */
    expectTotalCents: z.number().int().min(0).max(INT_MAX),
    /** The cash handed over: at least expectTotalCents (TENDERED_SHORT in @runout/domain/venue-pos). Required for cash. */
    tenderedCents: z.number().int().min(0).max(INT_MAX),
    /** IDEMPOTENCY_KEY in @runout/domain/venue-pos: the same on every retry of one checkout. */
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  })
  .refine((b) => b.tenderedCents >= b.expectTotalCents, { path: ["tenderedCents"], message: "The cash handed over is less than the total." });
export type CheckoutBody = z.infer<typeof CheckoutBody>;

/** One stretch of table time on a receipt, as it was billed. */
export type ReceiptTableTime = {
  tableTimeId: string;
  tableId: string;
  /** The player's name on it, if one was given. */
  label: string | null;
  hourlyCents: number;
  peakHourlyCents: number | null;
  /** ISO instants from the database's clock. */
  startedAt: string;
  endedAt: string;
  /** tableTimeSoFarCents to its end. */
  cents: number;
};

/** One line on a receipt, with the name and price copied when it was added. */
export type ReceiptLine = {
  lineId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineCents: number;
};

export type Receipt = {
  paymentId: string;
  venueId: string;
  venueName: string;
  /** The venue's time zone, for showing paidAt. */
  timezone: string;
  tabId: string;
  tabLabel: string;
  method: "cash";
  status: "succeeded";
  /** The venue's. */
  currency: string;
  /** Oldest first; all ended. */
  tableTimes: ReceiptTableTime[];
  /** The lines on the tab when it closed (not those taken off), oldest first. */
  lines: ReceiptLine[];
  /** From the ledger rows: table_time, item, tax, tip and rounding (0 when there is no row). */
  tableCents: number;
  itemsCents: number;
  subtotalCents: number;
  /** The venue's tax rate when it was paid. */
  taxRateBp: number;
  taxCents: number;
  tipCents: number;
  /** Cash only: -2 to +2, taking the total to the nearest 5 cents. */
  roundingCents: number;
  /** The payment's amount: subtotal + tax + tip + rounding; the ledger rows add up to it. */
  totalCents: number;
  /** The cash handed over, as stored. */
  tenderedCents: number;
  /** tenderedCents - totalCents, as stored. */
  changeCents: number;
  /** ISO instant from the database's clock. */
  paidAt: string;
  /** YYYY-MM-DD, as stored on its ledger rows. */
  businessDay: string;
};

/** POST .../checkout. replayed: true when the same key returned the first payment and nothing was written. */
export type CheckoutReply = { receipt: Receipt; replayed: boolean };

/** A $0 tab closed with no payment (logged in venue.empty_tab_closes). */
export type EmptyClose = {
  tabId: string;
  tabLabel: string;
  /** ISO instant from the database's clock: the tab's close time. */
  closedAt: string;
};

/** POST .../checkout for a tab that comes to $0: no receipt, no payment. replayed as for CheckoutReply. */
export type EmptyCloseReply = { receipt: null; closed: EmptyClose; replayed: boolean };

/** Everything POST .../checkout answers with 200. */
export type CheckoutAnswer = CheckoutReply | EmptyCloseReply;

/** GET .../payments/:paymentId. */
export type ReceiptReply = { receipt: Receipt };
