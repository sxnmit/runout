// The venue editor's form helpers: a profile round-trips through the form,
// empty boxes become nulls the server accepts, hours and event times read in
// the venue's own time zone, and a datetime box becomes the right instant
// across a change of clocks.

import test from "node:test";
import assert from "node:assert/strict";
import { checkVenueProfile } from "@runout/domain/venue-finder";
import { blankForm, bodyOf, eventWhen, formOf, hoursText, instantIn, tablesText } from "../lib/venue-form.ts";

test("a blank form with the required boxes filled passes the server's check", () => {
  const f = { ...blankForm(), name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto" };
  const r = checkVenueProfile(bodyOf(f));
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.value.latitude, null);
  assert.deepEqual(r.value.hours, [null, null, null, null, null, null, null]);
});

test("a full form round-trips, and a bad count is named by the server", () => {
  const f = blankForm();
  Object.assign(f, { name: "Shy", addressLine: "1 King", city: "Toronto", latitude: " 43.65 ", longitude: "-79.38", photos: "https://e.com/a.jpg\n\n https://e.com/b.jpg " });
  f.days[4] = { open: true, from: "18:00", to: "02:00" };
  f.tables["9ft"] = "6";
  const checked = checkVenueProfile(bodyOf(f));
  assert.ok(checked.ok);
  assert.deepEqual(checked.value.photos, ["https://e.com/a.jpg", "https://e.com/b.jpg"]);
  const back = formOf({ ...checked.value, id: "x", hidden: false, updatedAt: "", venueAccountId: null });
  assert.equal(back.latitude, "43.65");
  assert.deepEqual(back.days[4], { open: true, from: "18:00", to: "02:00" });
  assert.equal(back.tables["9ft"], "6");
  f.tables["8ft"] = "two";
  const bad = checkVenueProfile(bodyOf(f));
  assert.equal(bad.ok ? null : bad.field, "tables.8ft");
});

test("hours, event times and table counts in words", () => {
  assert.equal(hoursText(null), "Closed");
  assert.match(hoursText({ open: "18:00", close: "02:00" }), /^6:00\s?p\.?m\.? to 2:00\s?a\.?m\.?$/i);
  assert.match(eventWhen("2026-12-19T00:00:00Z", "America/Toronto"), /Fri.*Dec.*18.*7:00/);
  assert.equal(tablesText({ "9ft": 0, "8ft": 0, "7ft": 0, bar_box: 0 }), "");
  assert.equal(tablesText({ "9ft": 1, "8ft": 0, "7ft": 0, bar_box: 0 }), "1 table");
  assert.equal(tablesText({ "9ft": 6, "8ft": 0, "7ft": 2, bar_box: 0 }), "8 tables");
});

test("a time typed on the venue's clock becomes the right instant, in winter and summer", () => {
  assert.equal(instantIn("2026-12-18T19:00", "America/Toronto"), "2026-12-19T00:00:00.000Z");
  assert.equal(instantIn("2027-07-03T19:00", "America/Toronto"), "2027-07-03T23:00:00.000Z");
  // A fixed-offset zone (UTC-6 all year), so the check does not depend on the machine's time zone rules.
  assert.equal(instantIn("2026-12-18T19:00", "Etc/GMT+6"), "2026-12-19T01:00:00.000Z");
  assert.equal(instantIn("", "America/Toronto"), null);
  assert.equal(instantIn("tomorrow", "America/Toronto"), null);
});
