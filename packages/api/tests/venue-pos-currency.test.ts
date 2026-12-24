// Q8 (PR 360 review, blocker 3) through the checkout route on PGlite: cash is
// rounded to 5 cents only in CAD. Elsewhere (USD here, no tax) gets a $2.51
// item, a total not on a 5-cent mark, so a route that rounded every currency
// would show. The Tester's POS cases only take USD totals already on one.

import test from "node:test";
import assert from "node:assert/strict";
import { STALE_TOTAL } from "@runout/domain/venue-pos";
import { ELSEWHERE, ok, OTHER_OWNER, pgliteEnv, refused, STAFF } from "./venue-floor-shared.ts";
import { addLine, I_COLA, newTab } from "./venue-menu-shared.ts";
import { cash, checkout, ledgerOf, POS_SEED_SQL, receiptOf } from "./venue-pos-shared.ts";

const I_ODD = "13000000-0000-4000-8000-0000000000d1";
const SEED = `${POS_SEED_SQL}\ninsert into venue.menu_items (id, venue_id, name, price_cents) values ('${I_ODD}', '${ELSEWHERE}', 'Odd soda', 251);`;

test("a USD venue's cash checkout is exact to the cent: $2.51 is taken as $2.51, a rounded $2.50 is a stale total, no rounding row", async () => {
  const env = await pgliteEnv(SEED);
  try {
    const tabId = await newTab(env, "Odd", OTHER_OWNER, ELSEWHERE);
    await ok(addLine(env, OTHER_OWNER, tabId, { menuItemId: I_ODD }, ELSEWHERE), "the $2.51 item");
    await refused(checkout(env, OTHER_OWNER, tabId, cash(250, "usd-round-1", 300), ELSEWHERE), 409, "conflict", "a rounded USD total", STALE_TOTAL, "expectTotalCents");
    const paid = await ok(checkout(env, OTHER_OWNER, tabId, cash(251, "usd-exact-1", 300), ELSEWHERE), "the exact USD total");
    const r = paid.receipt;
    assert.deepEqual([r.currency, r.totalCents, r.roundingCents, r.tenderedCents, r.changeCents], ["USD", 251, 0, 300, 49]);
    assert.deepEqual((await ledgerOf(env, r.paymentId)).map((e) => e[0]).sort(), ["item"], "no rounding row");
    const again = await ok(receiptOf(env, OTHER_OWNER, r.paymentId, ELSEWHERE), "the receipt");
    assert.equal(again.receipt.totalCents, 251);
    assert.deepEqual(env.reports, [], "no server error reported");
  } finally {
    await env.close();
  }
});

test("the same kind of tab in CAD rounds: a cola at the hall ($3.39) is $3.40 in cash, the exact $3.39 is a stale total", async () => {
  const env = await pgliteEnv(SEED);
  try {
    const tabId = await newTab(env, "Cola");
    await ok(addLine(env, STAFF, tabId, { menuItemId: I_COLA }), "a cola");
    await refused(checkout(env, STAFF, tabId, cash(339, "cad-exact-1", 500)), 409, "conflict", "the unrounded CAD total", STALE_TOTAL, "expectTotalCents");
    const paid = await ok(checkout(env, STAFF, tabId, cash(340, "cad-round-1", 500)), "the rounded CAD total");
    assert.deepEqual([paid.receipt.currency, paid.receipt.totalCents, paid.receipt.roundingCents], ["CAD", 340, 1]);
    assert.deepEqual(env.reports, [], "no server error reported");
  } finally {
    await env.close();
  }
});
