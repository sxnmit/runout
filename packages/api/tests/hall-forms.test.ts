// The forms the web and the phone share for a venue's staff (0049 D-H08): a membership plan's
// draft (@runout/api/plan-form) and a hall page's form (@runout/api/venue-form). Both apps send
// what these build, so the bodies are pinned here once.

import test from "node:test";
import assert from "node:assert/strict";
import { planRefusal, type Plan } from "@runout/domain/membership";
import { centsOf, draftOf, EMPTY_PLAN, planBodyOf, priceText } from "../src/plan-form.ts";
import { blankForm, bodyOf, formOf } from "../src/venue-form.ts";
import type { VenueProfile } from "../src/venue-finder-contract.ts";

test("plan form: dollars become whole cents, anything else is refused", () => {
  assert.equal(centsOf("25"), 2500);
  assert.equal(centsOf(" $25.5 "), 2550);
  assert.equal(centsOf("25.05"), 2505);
  assert.equal(centsOf("0"), 0);
  assert.equal(centsOf("999999.99"), 99999999);
  for (const bad of ["", "25.555", "-5", "1,000", "ten", "1e3", "1000000", "$"]) assert.equal(centsOf(bad), null, bad);
});

test("plan form: a plan's draft and back give the same body; a bad price goes as -1 so the server names it", () => {
  const plan: Plan = { id: "p", venueId: "v", name: "Monthly", priceCents: 2550, interval: "year", eventDiscountPct: 15, currency: "CAD", active: true };
  assert.deepEqual(draftOf(plan), { name: "Monthly", price: "25.50", interval: "year", discount: "15" });
  assert.equal(draftOf({ ...plan, priceCents: 3000 }).price, "30");
  assert.deepEqual(planBodyOf(draftOf(plan)), { name: "Monthly", priceCents: 2550, interval: "year", eventDiscountPct: 15 });
  assert.equal(planRefusal(planBodyOf(draftOf(plan))), null);
  assert.deepEqual(planBodyOf({ ...EMPTY_PLAN, name: "  Weekend ", price: "ten" }), { name: "Weekend", priceCents: -1, interval: "month", eventDiscountPct: 0 });
  assert.equal(planRefusal(planBodyOf({ ...EMPTY_PLAN, name: "Weekend", price: "ten" })), "badPrice");
  assert.equal(priceText(3000, "CAD", "month"), "$30 a month");
  assert.equal(priceText(30050, "CAD", "year"), "$300.50 a year");
});

test("venue form: a profile becomes boxes and the boxes give the profile's own body back", () => {
  const v = {
    id: "h",
    name: "Shy Lounge",
    addressLine: "1 Queen St W",
    city: "Toronto",
    region: "ON",
    postalCode: "M5H 2N2",
    country: "CA",
    latitude: 43.65,
    longitude: -79.38,
    timezone: "America/Toronto",
    hours: [null, { open: "18:00", close: "02:00" }, null, null, null, null, null],
    tables: { "9ft": 4, "8ft": 2, "7ft": 0, bar_box: 1 },
    photos: ["https://shy.example/a.jpg", "https://shy.example/b.jpg"],
    phone: "416-555-0100",
    email: "hello@shy.example",
    website: "https://shy.example",
    about: "Pool every night.",
    hidden: false,
    venueAccountId: null,
    updatedAt: "2026-12-25T00:00:00.000Z",
  } as unknown as VenueProfile;
  const body = bodyOf(formOf(v));
  assert.deepEqual(body, {
    name: "Shy Lounge",
    addressLine: "1 Queen St W",
    city: "Toronto",
    region: "ON",
    postalCode: "M5H 2N2",
    country: "CA",
    latitude: "43.65",
    longitude: "-79.38",
    timezone: "America/Toronto",
    hours: v.hours,
    tables: { "9ft": 4, "8ft": 2, "7ft": 0, bar_box: 1 },
    photos: ["https://shy.example/a.jpg", "https://shy.example/b.jpg"],
    phone: "416-555-0100",
    email: "hello@shy.example",
    website: "https://shy.example",
    about: "Pool every night.",
  });
  const blank = bodyOf({ ...blankForm(), tables: { ...blankForm().tables, "9ft": "four" } });
  assert.equal(blank.latitude, null);
  assert.equal((blank.tables as Record<string, unknown>)["9ft"], "four", "a count that isn't a number goes as typed, so the server names the box");
  assert.deepEqual(blank.hours, [null, null, null, null, null, null, null]);
});
