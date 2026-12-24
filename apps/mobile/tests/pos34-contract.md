# POS3-4 phone contract: menu, tab lines and cash checkout on the phone

Test-first slice "POS3-4 phone". Written by the Team C Tester, 2026-12-24, from /tmp/team/pos-slices.md v1 (POS3 and POS4 list their phone screens for later), the "Not in this slice" notes in `packages/api/src/venue-menu-contract.ts` (POS3) and `packages/api/src/venue-pos-contract.ts` (POS4), and decisions.md (Dec 23 POS3, Dec 24 POS4, Dec 24 venue archive). Branch `agent/pos34-phone-menu-cash`: `agent/pos2-phone-floor` 7c80f81 (PR 358) with `agent/pos4-ledger-cash` d057b91 (PR 360) merged in.

This commit has the acceptance lines, the interfaces and failing tests, with stubs that only throw "POS3-4: ... is not built yet". No implementation. The Builder fills the stubs and writes the screens until every test below passes, without changing a test's meaning (a test that is wrong goes back to the Tester with the reason).

Scope: staff on the phone read the menu, put items on a tab, change a line's quantity, void a line with a reason, see the running total, and close a tab with cash (tip, tendered, change, the CAD rounded total, the $0 close), then see and share the receipt. An archived venue shows as closed. Only POS3's order routes and POS4's checkout and receipt routes, plus POS2's floor as it is. Behind the same venue mode flag (`EXPO_PUBLIC_VENUE_MODE`, POS2). No card code. No menu setup (that is the web venue app's, POS3's web screen).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| C | The phone calls only POS3's `GET /menu`, `POST/PATCH/DELETE .../tabs/:tabId/lines[/:lineId]` and POS4's `POST .../tabs/:tabId/checkout`, `GET .../payments/:paymentId`, with exactly their bodies (each passes the server's strict schema), signed in, ids encoded. No menu change, no card route. | pos34-client C1 to C6, pos34-screens G3 |
| M | The menu: hidden items left out (and a category with nothing shown), sections by category in the server's order, no category under "Other" last, price in the venue's money, stock in words ("3 left", "Sold out"), sold out shown but not addable, one add at most 99 or the stock left. Empty menu says managers add items on the web. | pos34-menu M1 to M6 |
| L | The tab shows its lines (not those taken off) with quantity, unit price and amount; the running total is table time so far plus items, tax on both, exact (no tip, no rounding), to the cent with the domain; quantity steps stay in 1 to 99 (to 0 is a void); the floor's tab rows add the items; Add items and Close tab are on only for an open tab while actions may run. | pos34-lines L1 to L9 |
| O | Add, change and void: one at a time; nothing sent offline or with no floor; quantity and void reason checked on the phone in the domain's words (nothing sent); success shows the server's tab at once and reads the floor once; a refusal shows the server's words and changes nothing; no answer is never resent (UNSURE, one floor read); the void reason is never in a note. | pos34-orders O1 to O12 |
| K | Cash totals are `tabCheckoutTotals` (method cash, the venue's currency) to the cent; CAD rounds once to 5 cents on the total with the tip in it, USD stays exact; the $0 close is a tab with nothing billed and no tip (a tab that only rounds to $0 is a payment of $0); amounts typed by staff; change; one-tap cash amounts; signed rounding line; the body; the payment key. | pos34-cash K1 to K13 |
| F | Checkout: one key per screen, the same on every send; short cash or a bad tip stopped on the phone; stale total re-reads the tab and keeps the key; no answer can be sent again only unchanged (POS4 replays it); used key gets a new key; paid or closed tab; $0 close; nothing sent after it's done, offline, or twice at once. | pos34-checkout F1 to F16 |
| R | The receipt: rows and totals from the receipt's own amounts, never worked out again; Tip and Cash rounding rows only when not 0; time on the venue's clock; business day as stored; share text with every row and no ids. | pos34-receipt R1 to R6 |
| Z | An archived venue (0224: its staff are taken off, so every venue route answers not-found naming no field) shows as closed on every venue screen; 0224's own words count too; a missing tab, line or payment is not a closed venue. | pos34-closed Z1 to Z4, pos34-orders O10 O11, pos34-checkout F13 F14 |
| W, G | The add, checkout and receipt screens exist under app/venue inside VenueGate (POS2's pos2-flag-gate tests then hold them behind the flag), are wired to the tested modules, carry no card code, and share the receipt as text, never as a file. | pos34-screens G1 to G3, W1 to W5 |

Count at this commit: 80 new tests, all in apps/mobile. Three pass on the stubs and stay as guards (K13 the tip limit words, G2 no card code, G3 only POS3 and POS4 routes). 77 fail. The behaviour tests were checked against a throwaway reference build of the nine new lib/venue modules and the one-line floor-view change (not committed): every test that needs no screen file passed there (74 of 80; with POS2's 67 tests still all passing), so a failure means missing code, not a wrong test. The 6 screen tests fail until the screens exist.

Run: `cd apps/mobile && node --conditions=react-server --test tests/pos34-*.test.ts` (react-server is needed by other phone tests, not these).

## Interfaces the Builder implements

All logic modules are plain `.ts` with no React Native import, so Node runs them. Stubs are in apps/mobile/lib/venue; their comments say what each does.

- `pos-client.ts`: `createPosClient(api)` over lib/api.ts, every call `auth: "required"`: `menu`, `addLine(venueId, tabId, menuItemId, quantity?)` (quantity sent only when given), `changeLine`, `voidLine` (DELETE with `{ reason }`), `checkout` (body passed as is), `receipt`. Ids through `route`. Exactly these six keys.
- `pos-paths.ts`: `addPath`, `checkoutPath`, `receiptPath(venueId, tabId, paymentId)`, through `route`.
- `closed.ts`: `VENUE_CLOSED`, `ARCHIVED_WORDS` (0224's words), `isVenueClosed(call)`, `closedLine(snapshot)`.
- `menu-view.ts`: `menuView(reply)`, `stockText`, `MENU_OTHER`, `SOLD_OUT`, `MENU_EMPTY`.
- `tab-lines.ts`: `linesView(tab)`, `runningTotals({ tab, taxRateBp, atMs })` (table time by `shownTableTimeCents`, items by each line's `lineCents`, then `checkoutTotals` with no tip), `nextQuantity`, `tabButtons({ venueId, tab, snapshot, busy })` (on when the tab is open and POS2's `canAct` holds).
- `order-actions.ts`: `createOrderActions({ client, venueId, tabId, floor, onTab?, onChange? })` with `state`, `add`, `change`, `voidLine`. Order of checks: busy (BUSY), offline (OFFLINE_NO_ACTIONS), no floor (NOT_LOADED), quantity (QUANTITY_RANGE) or reason (`checkVoidReason` from @runout/domain/venue-menu), then the call. The add sends `quantity` only above 1. Results and kinds as the stub's types; `closed` for `isVenueClosed` (VENUE_CLOSED, one floor read). BUSY, NOT_LOADED, OFFLINE_NO_ACTIONS and UNSURE are POS2's (lib/venue/actions.ts).
- `checkout.ts`: `cashTotals`, `parseMoney`, `changeDue`, `quickTendered`, `signedCents`, `checkoutLabel`, `checkoutBody`, `newCheckoutKey(randomBytes)`, `TIP_TOO_BIG`, `MONEY_UNREADABLE`, `NOTHING_OWED_LABEL`.
- `checkout-flow.ts`: `createCheckout({ client, venueId, tabId, online, newKey, readTab, onChange? })` with `state`, `pay`, `retry`. Phases as the stub's `CheckoutPhase`. Checks in `pay`, in order: sending (BUSY, nothing changes), done (ALREADY_DONE), offline, amounts not whole cents of 0 or more (MONEY_UNREADABLE), tip over MAX_TIP_CENTS (TIP_TOO_BIG), tendered short (TENDERED_SHORT from @runout/domain/venue-pos), unsure with a different body (SEND_SAME_FIRST), then the send.
- `receipt-view.ts`: `receiptView(receipt, hour12)`, `receiptShareText(view)`, `taxRateText(bp)`.
- `floor-view.ts` (POS2's, one change): an open tab row's `cents` and `amount` add the tab's `itemsCents`.
- `use-pos.ts` (new, not stubbed): `export const posClient = createPosClient(api)`, as use-floor.ts's `floorClient`.

### Screens (new or changed, not stubbed)

- `app/venue/[venueId]/tab/[tabId]/add.tsx` (new): `useFloor`, `posClient.menu`, `menuView` by section, tap to add with a quantity step up to the row's `maxQuantity`, sold-out rows disabled with their `stockText`, `MENU_EMPTY` when empty, the action note in a polite live region, `closedLine`/`isVenueClosed` show VENUE_CLOSED in place of the menu.
- `app/venue/[venueId]/tab/[tabId].tsx` (POS2's, changed): adds the lines (`linesView`), the running total (`runningTotals` at `serverNow`, ticking once a second as POS2's clocks do), minus and plus (`nextQuantity`, `change`), Void with a labelled reason box (`voidLine`), Add items and Close tab from `tabButtons` (Close tab opens checkout; POS2's `tabView` and its `closeTab` field stay for POS2's tests), VENUE_CLOSED when closed.
- `app/venue/[venueId]/tab/[tabId]/checkout.tsx` (new): the tab read as POS2's tab screen reads it; `cashTotals` with the floor's tax rate and currency at `serverNow`; tip box (`parseMoney`, a fixed amount only); tendered box with `quickTendered` buttons; `changeDue`; the rounding line (`signedCents`) when not 0; one button labelled by `checkoutLabel` that sends `pay` with the rounded total as `expectTotalCents` (tendered 0 for the $0 close); on `unsure` a Send again button (`retry`); on `stale` the new total after the re-read with the server's words; on `paid` `router.replace(receiptPath(...))`; on `closed-empty` a "Tab closed" line and back to the floor. One `createCheckout` per screen visit with `newCheckoutKey` on the phone's random source.
- `app/venue/[venueId]/tab/[tabId]/receipt/[paymentId].tsx` (new): `posClient.receipt`, `receiptView`, a Share button calling React Native's `Share.share({ message: receiptShareText(view) })`.

## Decisions taken here (small, decided and documented)

- No Card button at all in this slice (POS4's plan said "Card disabled until POS6"). The brief says no card code; POS6 adds the button with the reader.
- Receipts are shared as text through React Native's `Share`, not as a file through expo-sharing: a file would put a customer's name on the device (POS2's rule K).
- The tab screen's running total is exact (tax in, no tip, no rounding); only checkout shows the cash rounding, since card (POS6) stays exact.
- A checkout keeps one payment key for the screen visit. A lost reply may be sent again only unchanged, because POS4 replays the same key with the same body and refuses it with any change (IDEMPOTENCY_KEY_USED). A stale, paid, short or rate-limited refusal keeps the key, since POS4 stores no key for a refused checkout.
- Adds, edits and voids are never resent after no answer (POS3 takes no idempotency key, decisions.md Dec 23 Q1); staff see UNSURE and the floor is read again.
- One-tap cash amounts: exact, then the next $5, $10, $20, $50, $100 above, at most 4.
- An archived venue and a venue that took this account off its staff look the same to the phone (both are not-found with no field), so VENUE_CLOSED names both.
- Item names in notes are fine (menu text, not people); a void's reason is never in a note, and tab names stay under POS2's rule K.

## Open questions (for the lead)

- **Q1 (route the phone can't reach, POS2's Q1 again).** POS3 and POS4's routes are dispatched by apps/venue's `/api/v1` route; check whether apps/events' route (the phone's `EXPO_PUBLIC_RUNOUT_API_URL`) sends `/venues/:id/menu`, `/tabs/:id/lines` and `/tabs/:id/checkout` to the menu and POS handlers. Unit tests use fakes, so this only blocks the QA walk.
- **Q2 (0224's words).** If a checkout or line write races an archive, 0224's `refuse_archived` raises "This venue is archived..."; the menu and POS handlers don't map it, so it likely comes back as 500 internal. The phone reads those words as closed whatever the code; should the server answer them as a 409 (or the same not-found) instead?
- **Q3 (random source).** `newCheckoutKey` takes a byte source. Is `crypto.getRandomValues` available on the phone's engine in this Expo build, or should the Builder add expo-crypto (a new package is the lead's call)?
- **Q4 (POS2 leftover).** `tabView`'s `closeTab: { enabled: false, note: CLOSE_TAB_LATER }` and POS2's test of it are now out of date. Retire them when POS2 and this slice merge, or keep them?

## Needs a QA walk (can't be checked in Node)

1. Staff on a 375 pt screen: open a tab, Add items, pick Beer x2 and Nachos; the tab shows both and the running total; raise and lower Beer; void Nachos with a reason.
2. Sold-out and hidden items: hidden ones absent, sold-out shown and disabled; adding the last 3 of a stock item, then a fourth from a second phone is refused "That item is sold out.".
3. Checkout on a CAD venue: a total ending in 2 cents shows rounded down, $80 tendered shows change; Take cash goes to the receipt; Back doesn't reopen checkout; Share opens the share sheet with the receipt text.
4. Airplane mode at Take cash: Send again after reconnecting gives the same receipt, one payment on the server.
5. A $0 walk-up tab closes with "Close tab, nothing owed".
6. Archive the venue from the web (owner deletes it after a cash payment): the phone's floor, tab, add and checkout screens show VENUE_CLOSED within one poll.
