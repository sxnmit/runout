import { test } from "node:test";
import assert from "node:assert/strict";
import { ASK_HOST, noCodeHint, OTHER_PHONE_LINK } from "../lib/no-code-hint.ts";

test("a phone already on the list is pointed to a private link only where sign-ups get one", () => {
  // With 0011/0018: sign_up or the route says sign-ups here get private links.
  assert.equal(noCodeHint({ status: "listed", privateLinks: true }), OTHER_PHONE_LINK);
  // Without them (or an older server that does not say): no link was ever given, so the host it is.
  assert.equal(noCodeHint({ status: "listed" }), ASK_HOST);
  assert.equal(noCodeHint({ status: "listed", privateLinks: false }), ASK_HOST);
  assert.equal(ASK_HOST, "Can't make it? Ask the host to take you off the list.");
  assert.match(OTHER_PHONE_LINK, /private link/);
  assert.doesNotMatch(ASK_HOST, /link/);
});

test("a new place on the list that came with no code (a database without the codes) sends the player to the host", () => {
  assert.equal(noCodeHint({ status: "confirmed" }), ASK_HOST);
  assert.equal(noCodeHint({ status: "waitlisted" }), ASK_HOST);
  // A flag on anything but "listed" changes nothing: only a listed answer talks about another phone.
  assert.equal(noCodeHint({ status: "confirmed", privateLinks: true }), ASK_HOST);
});
