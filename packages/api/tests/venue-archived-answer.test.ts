// POS3-4 phone (apps/mobile/tests/pos34-contract.md, lead's answers Dec 24): what the phone
// gets when a venue is archived (0224) while a step runs, and that the phone's paths reach
// the menu and checkout handlers (the events app's /api/v1 sends them in the same order).
//
// Archiving takes every staff row off, so a later call is refused by the role check with
// NO_SUCH_VENUE. A step already past that check when the archive lands gets 0224's own words
// from the database (refuse_archived, raise exception: P0001). Those must come back as a
// clear 409 in those words, never a 500.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Store } from "@runout/db/server";
import { VENUE_ARCHIVED } from "@runout/domain/venue-floor";
import { isVenueFloorPath, isVenueMenuPath, isVenuePosPath } from "../src/server/index.ts";
import { addTabLine, changeTabLine, removeTabLine } from "../src/server/venue-menu.ts";
import { checkoutTab, readReceipt } from "../src/server/venue-pos.ts";

const here = dirname(fileURLToPath(import.meta.url));
const VENUE = "6f1c1d0e-4b7a-4c9e-9d2a-0a1b2c3d4e01";
const TAB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LINE = "b2b2b2b2-0000-4000-8000-000000000001";
const ITEM = "a1a1a1a1-0000-4000-8000-000000000001";
const PAYMENT = "c3c3c3c3-0000-4000-8000-000000000001";
const USER = "99999999-9999-4999-8999-999999999999";

/** What postgres.js throws for 0224's `raise exception` (SQLSTATE P0001). */
const archived = () => Object.assign(new Error(VENUE_ARCHIVED), { code: "P0001" });

/** A store whose menu and checkout steps pass the role check, then meet the archive. */
const racedStore = () =>
  ({
    menu: { atMenu: async () => Promise.reject(archived()) },
    pos: { atPos: async () => Promise.reject(archived()) },
  }) as unknown as Store;

const input = () => ({ store: racedStore(), venueId: VENUE, userId: USER, now: Date.parse("2026-12-24T03:00:00Z") });

test("0224's words are the domain's VENUE_ARCHIVED, word for word", () => {
  const sql = readFileSync(join(here, "..", "..", "db", "supabase", "migrations", "0224_venue_archive.sql"), "utf8");
  const raised = [...sql.matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]).filter((m) => /archived/i.test(m));
  assert.ok(raised.length >= 2, "0224 raises its archived words");
  for (const words of raised) assert.equal(words, VENUE_ARCHIVED);
});

test("a line add, change or void that meets the archive answers 409 conflict in 0224's words, not a server error", async () => {
  const outcomes = [
    await addTabLine({ ...input(), tabId: TAB, body: { menuItemId: ITEM } }),
    await changeTabLine({ ...input(), tabId: TAB, lineId: LINE, body: { quantity: 2 } }),
    await removeTabLine({ ...input(), tabId: TAB, lineId: LINE, body: { reason: "Spilled" } }),
  ];
  for (const o of outcomes) assert.deepEqual(o, { ok: false, code: "conflict", message: VENUE_ARCHIVED });
});

test("a cash checkout or a receipt read that meets the archive answers 409 conflict in 0224's words, not a server error", async () => {
  const body = { method: "cash" as const, tipCents: 0, expectTotalCents: 500, tenderedCents: 500, idempotencyKey: "co-archived-race-01" };
  assert.deepEqual(await checkoutTab({ ...input(), tabId: TAB, body }), { ok: false, code: "conflict", message: VENUE_ARCHIVED });
  assert.deepEqual(await readReceipt({ ...input(), paymentId: PAYMENT }), { ok: false, code: "conflict", message: VENUE_ARCHIVED });
});

test("other database words are still a server error (thrown), so nothing unknown is passed on", async () => {
  const store = { pos: { atPos: async () => Promise.reject(Object.assign(new Error("something else"), { code: "P0001" })) } } as unknown as Store;
  const body = { method: "cash" as const, tipCents: 0, expectTotalCents: 500, tenderedCents: 500, idempotencyKey: "co-archived-race-02" };
  await assert.rejects(checkoutTab({ store, venueId: VENUE, userId: USER, now: 0, tabId: TAB, body }), /something else/);
});

test("every path the phone's venue client calls reaches its handler: menu and lines to the menu, checkout and receipts to the checkout", () => {
  const v = `/api/v1/venues/${VENUE}`;
  const menu = [`${v}/menu`, `${v}/tabs/${TAB}/lines`, `${v}/tabs/${TAB}/lines/${LINE}`];
  const pos = [`${v}/tabs/${TAB}/checkout`, `${v}/payments/${PAYMENT}`];
  const floor = [`${v}/floor`, `${v}/tabs/${TAB}`, `${v}/tabs`, `${v}/table-time`];
  for (const p of menu) assert.deepEqual([isVenuePosPath(p), isVenueMenuPath(p), isVenueFloorPath(p)], [false, true, false], p);
  for (const p of pos) assert.deepEqual([isVenuePosPath(p), isVenueMenuPath(p), isVenueFloorPath(p)], [true, false, false], p);
  for (const p of floor) assert.deepEqual([isVenuePosPath(p), isVenueMenuPath(p), isVenueFloorPath(p)], [false, false, true], p);
});
