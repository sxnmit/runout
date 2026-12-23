// POS2 test-first (tests/pos2-contract.md) A1: only venue staff see venue mode, and only
// their own venues; the build flag keeps it out of the store build.
import test from "node:test";
import assert from "node:assert/strict";
import type { ApiCall } from "../lib/api.ts";
import type { MyVenuesReply } from "@runout/api/contract";
import { venueModeFrom } from "../lib/venue/flag.ts";
import { createFloorClient } from "../lib/venue/client.ts";
import { NO_VENUES, VENUE_ENTRY_LABEL, VENUE_HOME, floorPath, tabPath, venueEntry, venueListView } from "../lib/venue/entry.ts";
import { OTHER_VENUE, VENUE, err, fakeServer, myVenuesReply, ok } from "./pos2-fakes.ts";

const answered = (venues: MyVenuesReply["venues"]): ApiCall<MyVenuesReply> => ({ ok: true, status: 200, data: myVenuesReply(venues) });
const one = [{ venueId: VENUE, name: "Shy Lounge", role: "staff" as const }];

test("A1 the build flag is on only for 1 or true", () => {
  for (const on of ["1", "true", "TRUE", " true "]) assert.equal(venueModeFrom(on), true, on);
  for (const off of [undefined, null, "", "0", "false", "yes", "on", "2"]) assert.equal(venueModeFrom(off), false, String(off));
});

test("A1 a staff account with the flag on sees the Venue staff row", () => {
  assert.deepEqual(venueEntry({ flagOn: true, signedIn: true, venues: answered(one) }), { show: true, label: VENUE_ENTRY_LABEL, path: VENUE_HOME });
  assert.equal(VENUE_ENTRY_LABEL, "Venue staff");
  assert.equal(VENUE_HOME, "/venue");
});

test("A1 a player account (no venues) sees no venue entry at all", () => {
  assert.deepEqual(venueEntry({ flagOn: true, signedIn: true, venues: answered([]) }), { show: false });
});

test("A1 the row stays hidden with the flag off, signed out, before the read, or when the read fails", () => {
  assert.deepEqual(venueEntry({ flagOn: false, signedIn: true, venues: answered(one) }), { show: false });
  assert.deepEqual(venueEntry({ flagOn: true, signedIn: false, venues: answered(one) }), { show: false });
  assert.deepEqual(venueEntry({ flagOn: true, signedIn: true, venues: null }), { show: false });
  const failed: ApiCall<MyVenuesReply> = { ok: false, code: "offline", message: "x", field: null, status: 0 };
  assert.deepEqual(venueEntry({ flagOn: true, signedIn: true, venues: failed }), { show: false });
});

test("A1 the picker lists exactly the reply's venues, by name, with the role in words", () => {
  const rows = venueListView(
    myVenuesReply([
      { venueId: OTHER_VENUE, name: "Wild Card", role: "manager" },
      { venueId: VENUE, name: "Shy Lounge", role: "owner" },
    ]),
  );
  assert.deepEqual(
    rows.map((r) => [r.venueId, r.name, r.roleLabel, r.path]),
    [
      [VENUE, "Shy Lounge", "Owner", `/venue/${VENUE}/floor`],
      [OTHER_VENUE, "Wild Card", "Manager", `/venue/${OTHER_VENUE}/floor`],
    ],
  );
  assert.deepEqual(venueListView(myVenuesReply([])), []);
  assert.equal(NO_VENUES, "You're not on the staff of any venue.");
});

test("A1 venue paths encode their ids, so an id can't leave the venue screens", () => {
  assert.equal(floorPath(VENUE), `/venue/${VENUE}/floor`);
  assert.equal(floorPath("../account"), "/venue/..%2Faccount/floor");
  assert.equal(tabPath(VENUE, "a/b"), `/venue/${VENUE}/tab/a%2Fb`);
});

test("A1 the venues read is GET /venues with the sign-in, and sends nothing when signed out", async () => {
  const server = fakeServer(() => ok(myVenuesReply(one)));
  const got = await createFloorClient(server.api).myVenues();
  assert.ok(got.ok);
  assert.deepEqual(got.data, myVenuesReply(one));
  assert.equal(server.sent.length, 1);
  assert.equal(server.sent[0].method, "GET");
  assert.equal(server.sent[0].path, "/venues");
  assert.equal(server.sent[0].headers.authorization, "Bearer token-abc");

  const out = fakeServer(() => ok(myVenuesReply(one)), { token: null });
  const none = await createFloorClient(out.api).myVenues();
  assert.equal(none.ok, false);
  assert.equal(!none.ok && none.code, "not-signed-in");
  assert.equal(out.sent.length, 0);
});

test("A1 a floor read for a venue the account isn't staff at answers the server's not-found", async () => {
  const server = fakeServer(() => err(404, "not-found", "There is no such venue."));
  const got = await createFloorClient(server.api).floor(OTHER_VENUE);
  assert.equal(got.ok, false);
  assert.equal(!got.ok && got.code, "not-found");
  assert.equal(!got.ok && got.message, "There is no such venue.");
  assert.equal(server.sent[0].path, `/venues/${OTHER_VENUE}/floor`);
});
