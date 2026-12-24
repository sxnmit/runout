// POS3-4 phone test-first (tests/pos34-contract.md) Z: an archived venue (0224) shows as
// closed. Archiving takes the staff off, so every venue route answers not-found with no field;
// the database's own archived words count too.
import test from "node:test";
import assert from "node:assert/strict";
import { NO_SUCH_VENUE } from "@runout/domain/venue-floor";
import type { ApiCall } from "../lib/api.ts";
import { ARCHIVED_WORDS, VENUE_CLOSED, closedLine, isVenueClosed } from "../lib/venue/closed.ts";
import type { FloorSnapshot } from "../lib/venue/poller.ts";
import { VENUE, floorReply } from "./pos2-fakes.ts";

const failed = (code: string, message: string, field: string | null = null): ApiCall<unknown> => ({ ok: false, code: code as never, message, field, status: code === "not-found" ? 404 : 409 });

test("Z1 not-found naming no field is a closed venue; naming a tab, line, item or payment is not", () => {
  assert.equal(isVenueClosed(failed("not-found", NO_SUCH_VENUE)), true);
  for (const field of ["tabId", "lineId", "menuItemId", "paymentId"]) assert.equal(isVenueClosed(failed("not-found", "No such row.", field)), false, field);
});

test("Z2 0224's archived words are a closed venue whatever code carries them", () => {
  assert.equal(ARCHIVED_WORDS, "This venue is archived. Nothing can be added to it or changed.");
  for (const code of ["conflict", "internal", "invalid", "refused"]) assert.equal(isVenueClosed(failed(code, ARCHIVED_WORDS)), true, code);
});

test("Z3 other refusals, no answer and success are not a closed venue", () => {
  assert.equal(isVenueClosed(failed("conflict", "That tab is already paid.")), false);
  assert.equal(isVenueClosed(failed("offline", "Couldn't reach Runout.")), false);
  assert.equal(isVenueClosed({ ok: true, data: {}, status: 200 }), false);
});

test("Z4 a floor that went gone shows VENUE_CLOSED; a floor that is there shows nothing", () => {
  const base: FloorSnapshot = { venueId: VENUE, received: { reply: floorReply(), receivedAtMs: 1 }, load: "ready", online: true, lastGoodMs: 1, message: null };
  assert.equal(closedLine(base), null);
  assert.equal(closedLine({ ...base, received: null, load: "gone", message: NO_SUCH_VENUE }), VENUE_CLOSED);
  assert.equal(closedLine({ ...base, load: "error", message: ARCHIVED_WORDS }), VENUE_CLOSED);
  assert.equal(closedLine({ ...base, received: null, load: "signed-out", message: "Sign in" }), null);
  assert.match(VENUE_CLOSED, /closed/);
});
