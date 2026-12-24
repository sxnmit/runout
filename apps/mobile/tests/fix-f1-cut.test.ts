// QA F1 (director phone QA, Dec 23): a cut above the entry fee was saved, and the Payouts tab
// then showed $0 for 1st and 2nd with no warning. The Payouts fields now refuse it from either
// side, with cutProblem's words, and save nothing. How prizes are worked out is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { payouts } from "@runout/domain/engine";
import { settingChange } from "../components/director/payouts/payouts-view.ts";
import { event, held, phone } from "./dms5-fixtures.ts";

test("F1: a cut above the entry is refused on the Payouts tab, with a reason", () => {
  const t = event(4, { entryFee: 30, houseFee: 5, firstPct: 70 }, { paid: 4 });
  assert.deepEqual(settingChange(t, "houseFee", "50"), { kind: "error", error: "Your cut can't be more than the entry fee ($30)" });
  assert.equal(settingChange(t, "houseFee", "30").kind, "save", "the cut can be the whole entry");
  assert.equal(settingChange(t, "houseFee", "$6").kind, "save");
});

test("F1: an entry below the cut is refused too; a free event's $0 entry is not", () => {
  const t = event(4, { entryFee: 30, houseFee: 5, firstPct: 70 });
  assert.deepEqual(settingChange(t, "entryFee", "3"), { kind: "error", error: "The entry fee can't be less than your cut ($5)" });
  assert.equal(settingChange(t, "entryFee", "5").kind, "save");
  assert.equal(settingChange(t, "entryFee", "0").kind, "save");
});

test("F1 on a device: the refused cut saves nothing and the prizes stay as they were", async () => {
  const p = await phone(event(4, { entryFee: 30, houseFee: 5, firstPct: 70 }, { paid: 4 }));
  const before = payouts(held(p));
  const change = settingChange(held(p), "houseFee", "50");
  // What the tab does on leaving the field: only a "save" is applied.
  if (change.kind === "save") await p.event.apply(change.step);
  assert.equal(change.kind, "error");
  assert.equal(p.fake.saves().length, 0, "the server saw no save");
  assert.equal(held(p).houseFee, 5);
  assert.deepEqual(payouts(held(p)), before);
  assert.ok(before.first > 0 && before.second > 0);
});
