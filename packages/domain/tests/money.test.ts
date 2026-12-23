import test from "node:test";
import assert from "node:assert/strict";
import { MAX_ENTRY, cutProblem, parseWhole } from "../src/money.ts";

// What a director types into a dollar or count field (#162). A typo is refused
// with a reason, never read as $0 or as the digits that happen to be in it.

const ok = (text: string, rule?: Parameters<typeof parseWhole>[1]) => {
  const r = parseWhole(text, rule);
  assert.ok(r.ok, `${JSON.stringify(text)} should read as a number, got ${r.ok ? "" : r.error}`);
  return r.value;
};
const refused = (text: string, rule?: Parameters<typeof parseWhole>[1]) => {
  const r = parseWhole(text, rule);
  assert.ok(!r.ok, `${JSON.stringify(text)} should be refused, read as ${r.ok ? r.value : ""}`);
  return r.error;
};

test("a typo in a dollar amount is refused, not read as $0 or $2", () => {
  const money = { money: true };
  assert.equal(refused("2O", money), "Enter a whole dollar amount, like 20");
  for (const typo of ["O", "20O", "2 0", "twenty", "1e3", "0x10", "20$", "$$20", "1,50", "20,"]) refused(typo, money);
});

test("dollar amounts typed the usual ways are read as whole dollars", () => {
  const money = { money: true };
  assert.equal(ok("20", money), 20);
  assert.equal(ok(" 20 ", money), 20);
  assert.equal(ok("$20", money), 20);
  assert.equal(ok("$ 20", money), 20);
  assert.equal(ok("20.00", money), 20);
  assert.equal(ok("20.0", money), 20);
  assert.equal(ok("1,500", money), 1500);
  assert.equal(ok("1,500.00", money), 1500);
  assert.equal(ok("0", money), 0);
  assert.equal(ok("007", money), 7);
});

test("cents, negatives, empty and out-of-range amounts each say why", () => {
  const money = { money: true, max: MAX_ENTRY };
  assert.equal(refused("20.50", money), "Whole dollars only, like 20");
  assert.equal(refused("1,500.50", { money: true }), "Whole dollars only, like 20");
  assert.equal(refused("-5", money), "An amount can't be negative");
  assert.equal(refused("-$5", money), "An amount can't be negative");
  assert.equal(refused("", money), "Enter an amount in dollars");
  assert.equal(refused("   ", money), "Enter an amount in dollars");
  assert.equal(refused("10001", money), "No more than $10,000");
  assert.equal(refused("0", { money: true, min: 1 }), "At least $1");
});

test("counts take digits only", () => {
  assert.equal(ok("2"), 2);
  assert.equal(ok("0"), 0);
  assert.equal(refused("2O"), "Enter a whole number, like 2");
  assert.equal(refused("$2"), "Enter a whole number, like 2", "a count is not money");
  assert.equal(refused("1.0"), "Enter a whole number, like 2");
  assert.equal(refused("-1"), "Can't be negative");
  assert.equal(refused(""), "Enter a number");
  assert.equal(refused("0", { min: 1 }), "At least 1");
  assert.equal(refused("1000", { max: 999 }), "No more than 999");
});

test("a cut above the entry fee is refused from either field; a free event's entry is not (F1)", () => {
  assert.equal(cutProblem("houseFee", 30, 50), "Your cut can't be more than the entry fee ($30)");
  assert.equal(cutProblem("houseFee", 30, 30), null, "the cut can be the whole entry");
  assert.equal(cutProblem("houseFee", 30, 0), null);
  assert.equal(cutProblem("houseFee", 0, 5), "Your cut can't be more than the entry fee ($0)");
  assert.equal(cutProblem("houseFee", 1500, 2000), "Your cut can't be more than the entry fee ($1,500)");
  assert.equal(cutProblem("entryFee", 3, 5), "The entry fee can't be less than your cut ($5)");
  assert.equal(cutProblem("entryFee", 5, 5), null);
  assert.equal(cutProblem("entryFee", 0, 5), null, "a free event takes no money, so its cut doesn't matter");
});
