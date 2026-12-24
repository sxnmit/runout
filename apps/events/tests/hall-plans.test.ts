// A hall's membership plans on its public page and the venue accounts its
// staff may link it to (lib/hall-plans.ts, #344).

import test from "node:test";
import assert from "node:assert/strict";
import { linkChoices, linkedText, ownsLink, planLine, plansPath, priceText, shownPlans } from "../lib/hall-plans.ts";

const plan = (over: Partial<{ id: string; name: string; priceCents: number; currency: string; interval: "month" | "year"; eventDiscountPct: number; active: boolean }> = {}) => ({
  id: "p1",
  name: "Regular",
  priceCents: 2500,
  currency: "CAD",
  interval: "month" as const,
  eventDiscountPct: 0,
  active: true,
  ...over,
});

test("a plan in one line: name, price, every month or year, and the event discount when there is one", () => {
  assert.equal(planLine(plan()), "Regular, $25 a month");
  assert.equal(planLine(plan({ name: "Gold", priceCents: 25050, interval: "year", eventDiscountPct: 10 })), "Gold, $250.50 a year, 10% off event entries");
  assert.equal(priceText(0, "CAD"), "$0");
  assert.match(priceText(1999, "USD"), /19\.99/);
});

test("only open plans show, cheapest first, then by name", () => {
  const shown = shownPlans([plan({ id: "a", name: "B", priceCents: 3000 }), plan({ id: "b", name: "Closed", active: false, priceCents: 100 }), plan({ id: "c", name: "A", priceCents: 3000 }), plan({ id: "d", priceCents: 1000 })]);
  assert.deepEqual(shown.map((p) => p.id), ["d", "c", "a"]);
});

test("the plans page address is the venue account's, escaped", () => {
  assert.equal(plansPath("00000000-0000-4000-8000-00000000c344"), "/memberships/venue/00000000-0000-4000-8000-00000000c344");
  assert.equal(plansPath("a/b"), "/memberships/venue/a%2Fb");
});

test("staff are offered only the venue accounts they own, by name", () => {
  const mine = [
    { venueId: "v3", name: "Shy Lounge", role: "staff" },
    { venueId: "v2", name: "Oli's", role: "manager" },
    { venueId: "v1", name: "Cue Club", role: "owner" },
  ];
  assert.deepEqual(linkChoices(mine), [{ venueId: "v1", name: "Cue Club" }]);
  assert.deepEqual(linkChoices([]), []);
});

test("the edit page names the link in plain words", () => {
  assert.match(linkedText(null, []), /^Not linked/);
  assert.equal(linkedText("v1", [{ venueId: "v1", name: "Cue Club" }]), "Linked to Cue Club. Its open membership plans show on this page.");
  assert.match(linkedText("v9", [{ venueId: "v1", name: "Cue Club" }]), /you don't own.*Only an owner of that venue account can change it; you can unlink it/);
});

test("only an owner of the linked venue account may unlink or change it", () => {
  const choices = [{ venueId: "v1", name: "Cue Club" }];
  assert.equal(ownsLink("v1", choices), true);
  assert.equal(ownsLink("v9", choices), false);
  assert.equal(ownsLink(null, choices), false);
});
