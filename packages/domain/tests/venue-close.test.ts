// The words and rules for a venue account's only owner deleting their account
// (decision 0053): the server's refusal, the account page's advice, the venue
// delete's confirmation, and the audit actions 0246 adds.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  VENUE_CLOSE_AUDIT_ACTIONS,
  VENUE_DELETE_WORDS,
  isVenueDeleteConfirmation,
  lastOwnerDeleteMessage,
  soleOwnerAdvice,
} from "../src/venue-close.ts";

test("the refusal names every venue, joined in plain words", () => {
  assert.equal(
    lastOwnerDeleteMessage(["The Rack"]),
    "You are The Rack's only owner. Make someone else an owner, or delete the venue account, before you delete your account.",
  );
  assert.equal(lastOwnerDeleteMessage(["A", "B"]), "You are the only owner of A and B. Make someone else an owner, or delete the venue account, before you delete your account.");
  assert.match(lastOwnerDeleteMessage(["A", "B", "C"]), /only owner of A, B and C\./);
  for (const words of [lastOwnerDeleteMessage(["A", "B"]), ...Object.values(VENUE_DELETE_WORDS).filter((w) => typeof w === "string")]) {
    assert.equal(/—/.test(words as string), false, "no em dashes");
  }
});

test("advice says the way through, and says when deleting isn't open", () => {
  const open = soleOwnerAdvice({ venueId: "v", name: "The Rack", removable: true });
  assert.match(open, /Make someone on its staff an owner \(or invite one\), or delete the venue account/);
  const kept = soleOwnerAdvice({ venueId: "v", name: "The Rack", removable: false });
  assert.match(kept, /can't be deleted here/);
  assert.doesNotMatch(kept, /or delete the venue account/);
});

test("the venue delete is confirmed by its name, any case, spaces at the ends ignored", () => {
  assert.equal(isVenueDeleteConfirmation("The Rack", "The Rack"), true);
  assert.equal(isVenueDeleteConfirmation("  the rack ", "The Rack"), true);
  assert.equal(isVenueDeleteConfirmation("The Rac", "The Rack"), false);
  assert.equal(isVenueDeleteConfirmation("", ""), false, "an empty name confirms nothing");
  assert.equal(isVenueDeleteConfirmation("   ", " "), false);
  assert.equal(isVenueDeleteConfirmation(undefined, "The Rack"), false);
  assert.equal(isVenueDeleteConfirmation(42, "42"), false);
});

test("0246 adds exactly these audit actions", () => {
  assert.deepEqual([...VENUE_CLOSE_AUDIT_ACTIONS], ["account.deletion_failed", "venue.deleted"]);
  const sql = readFileSync(new URL("../../db/supabase/migrations/0246_last_owner_delete.sql", import.meta.url), "utf8");
  for (const action of VENUE_CLOSE_AUDIT_ACTIONS) assert.ok(sql.includes(`'${action}'`), action);
});
