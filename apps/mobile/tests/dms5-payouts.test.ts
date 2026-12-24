// DMS5 test-first (tests/dms5-contract.md): the Payouts tab shows exactly the web's money, from
// the same domain functions, and refuses money typos with the web's words without saving.
import test from "node:test";
import assert from "node:assert/strict";
import { endEarly, payouts, setPaid, updateSettings, type Tournament } from "@runout/domain/engine";
import { MAX_ENTRY } from "@runout/domain/money";
import { directorPot } from "@runout/domain/director/pot";
import {
  DEPOSIT_NOTE,
  LOCKED_NOTE,
  NEW_ENTRY_NOTE,
  SETTING_FIELDS,
  depositStep,
  fieldLocked,
  payoutsView,
  settingChange,
} from "../components/director/payouts/payouts-view.ts";
import { event, held, idOf, phone, play, playDownTo, serverCopy, started } from "./dms5-fixtures.ts";

// Pot sizes the web director shows today, worked out by hand from payouts() (engine.ts):
// expected = collected + owing x entry; house = min(expected, players x cut); prize = expected - house;
// first = Math.round(prize x pct / 100) (a half dollar goes to 1st); second = prize - first.
const POTS: { name: string; t: () => Tournament; expected: number; house: number; prize: number; first: number; second: number; collected: number }[] = [
  { name: "2 x $30, $5 cut, 70%", t: () => event(2, { entryFee: 30, houseFee: 5, firstPct: 70 }, { paid: 2 }), expected: 60, house: 10, prize: 50, first: 35, second: 15, collected: 60 },
  { name: "3 x $25, no cut, 70%: 52.5 rounds up to 1st", t: () => event(3, { entryFee: 25, houseFee: 0, firstPct: 70 }, { paid: 1 }), expected: 75, house: 0, prize: 75, first: 53, second: 22, collected: 25 },
  { name: "5 x $15, $3 cut, 65%", t: () => event(5, { entryFee: 15, houseFee: 3, firstPct: 65 }, { paid: 5 }), expected: 75, house: 15, prize: 60, first: 39, second: 21, collected: 75 },
  { name: "7 x $20, $5 cut, 55%: 57.75 rounds to 58", t: () => event(7, { entryFee: 20, houseFee: 5, firstPct: 55 }, { paid: 3 }), expected: 140, house: 35, prize: 105, first: 58, second: 47, collected: 60 },
  { name: "1 x $10, $20 cut: the cut never passes the entries", t: () => event(1, { entryFee: 10, houseFee: 20, firstPct: 70 }), expected: 10, house: 10, prize: 0, first: 0, second: 0, collected: 0 },
  { name: "13 x $35, $5 cut, 100%: no 2nd place", t: () => event(13, { entryFee: 35, houseFee: 5, firstPct: 100 }, { paid: 13 }), expected: 455, house: 65, prize: 390, first: 390, second: 0, collected: 455 },
  { name: "9 x $10,000 (the most an entry can be), 51%", t: () => event(9, { entryFee: MAX_ENTRY, houseFee: 0, firstPct: 51 }, { paid: 9 }), expected: 90000, house: 0, prize: 90000, first: 45900, second: 44100, collected: 90000 },
  { name: "4 players, 3 paid at $20, then the entry goes to $50", t: () => updateSettings(event(4, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 3 }), { entryFee: 50 }), expected: 110, house: 20, prize: 90, first: 63, second: 27, collected: 60 },
];

for (const pot of POTS) {
  test(`A1: ${pot.name}: the phone's payouts are the web's, to the dollar`, () => {
    const t = pot.t();
    const view = payoutsView(t);
    assert.deepEqual(view.payouts, payouts(t), "the domain's own payouts, unchanged");
    const p = view.payouts;
    assert.deepEqual(
      { expected: p.expected, house: p.house, prize: p.prize, first: p.first, second: p.second, collected: p.collected },
      { expected: pot.expected, house: pot.house, prize: pot.prize, first: pot.first, second: pot.second, collected: pot.collected },
    );
    assert.equal(view.pot, directorPot(t));
    assert.equal(view.pot, pot.expected, "the header pot is Payouts' Entries total (#178)");
    assert.deepEqual(view.places, [
      { label: "1st place", amount: pot.first },
      { label: "2nd place", amount: pot.second },
    ]);
    assert.equal(view.split, null);
    for (const line of [...(view.places ?? []), ...view.lines]) assert.ok(Number.isInteger(line.amount) && line.amount >= 0, "whole dollars only");
  });
}

test("A1: the three lines read as the web's: entries, your cut, collected so far", () => {
  const t = event(4, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 3 });
  assert.deepEqual(payoutsView(t).lines, [
    { label: "4 players × $20", amount: 80 },
    { label: "Your cut", amount: 20 },
    { label: "Collected so far (3 of 4)", amount: 60 },
  ]);
  assert.equal(payoutsView(t).owingNote, "Still owing: Di");
  assert.equal(payoutsView(t).otherFeeNote, null);
});

test("A1, D6: paid amounts are recorded: after an entry change the entries line and the note say so", () => {
  const t = updateSettings(event(4, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 3 }), { entryFee: 50 });
  const view = payoutsView(t);
  assert.deepEqual(view.lines[0], { label: "Entries (4 players)", amount: 110 });
  assert.equal(view.otherFeeNote, "3 players paid before the entry changed to $50. Collected counts what each player paid.");
  const one = updateSettings(event(2, { entryFee: 20 }, { paid: 1 }), { entryFee: 30 });
  assert.equal(payoutsView(one).otherFeeNote, "1 player paid before the entry changed to $30. Collected counts what each player paid.");
  assert.equal(view.newEntryNote, NEW_ENTRY_NOTE);
  assert.equal(NEW_ENTRY_NOTE, "A new entry applies to players who pay from now on. Anyone already paid stays at what they paid.");
  assert.equal(payoutsView(event(2, {}, { paid: 0 })).newEntryNote, null, "nobody paid yet: no note");
});

test("A1: ended early, the split is the web's: each, names, and the leftover dollars to settle by hand", () => {
  // 6 players with 1 life each: two results put two out, four split $102 ($120 less $18 cut).
  const t = endEarly(play(started(event(6, { entryFee: 20, houseFee: 3, firstPct: 70 }, { paid: 6, lives: 1 })), 2), "");
  const view = payoutsView(t);
  const p = payouts(t);
  assert.equal(p.prize, 102);
  assert.ok(p.split);
  assert.equal(p.split.players.length, 4);
  assert.equal(p.split.each, 25);
  assert.equal(p.split.leftover, 2);
  assert.equal(view.places, null);
  assert.deepEqual(view.split, {
    heading: "Each of 4 gets",
    each: 25,
    line: `${p.split.players.map((x) => x.name).join(", ")} split $102. $2 doesn't split evenly. Settle it yourself.`,
  });
  const even = endEarly(started(event(4, { entryFee: 20, houseFee: 5 }, { paid: 4 })), "");
  assert.equal(payoutsView(even).split?.line, "Ann, Bo, Cy, Di split $60.", "no leftover sentence when it splits evenly");
});

test("A2: each field uses the web's label and parseWhole rule (entry and cut up to MAX_ENTRY, not MAX_DOLLARS)", () => {
  assert.deepEqual(SETTING_FIELDS, {
    entryFee: { label: "Entry ($)", rule: { money: true, max: MAX_ENTRY } },
    houseFee: { label: "Your cut each ($)", rule: { money: true, max: MAX_ENTRY } },
    firstPct: { label: "1st gets (%)", rule: { min: 50, max: 100 } },
    tables: { label: "Tables", rule: { min: 1, max: 100 } },
  });
});

const TYPOS: [string, string, string][] = [
  ["entryFee", "12.5", "Whole dollars only, like 20"],
  ["entryFee", "12.50", "Whole dollars only, like 20"],
  ["entryFee", "1e3", "Enter a whole dollar amount, like 20"],
  ["entryFee", "-5", "An amount can't be negative"],
  ["entryFee", "$-5", "An amount can't be negative"],
  ["entryFee", "10001", "No more than $10,000"],
  ["entryFee", "2O", "Enter a whole dollar amount, like 20"],
  ["houseFee", "abc", "Enter a whole dollar amount, like 20"],
  ["houseFee", "0x10", "Enter a whole dollar amount, like 20"],
  ["houseFee", "Infinity", "Enter a whole dollar amount, like 20"],
  ["houseFee", "20000", "No more than $10,000"],
  ["firstPct", "49", "At least 50"],
  ["firstPct", "101", "No more than 100"],
  ["firstPct", "70.5", "Enter a whole number, like 2"],
  ["tables", "0", "At least 1"],
  ["tables", "-1", "Can't be negative"],
];

for (const [field, text, words] of TYPOS) {
  test(`A2: ${field} "${text}" is refused with the web's words "${words}"`, () => {
    const t = event(3, { entryFee: 20, houseFee: 5, firstPct: 70 });
    assert.deepEqual(settingChange(t, field as "entryFee", text), { kind: "error", error: words });
  });
}

test("A2: a refused amount saves nothing: no apply, no save, the copy is as it was", async () => {
  const p = await phone(event(3, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 1 }));
  const before = JSON.stringify(held(p));
  for (const [field, text] of TYPOS) {
    const change = settingChange(held(p), field as "entryFee", text);
    // What the tab does on leaving the field: only a "save" is applied.
    if (change.kind === "save") await p.event.apply(change.step);
  }
  assert.equal(p.fake.saves().length, 0, "the server saw no save");
  assert.equal(JSON.stringify(held(p)), before);
  assert.equal(p.event.canUndo(), false);
});

test("A2: amounts the web accepts are accepted the same way: $, commas, a .00 and spaces", () => {
  const t = event(3, { entryFee: 20 });
  for (const [text, value] of [["$25", 25], [" 1,500 ", 1500], ["40.00", 40], ["10,000", 10000], ["0", 0]] as const) {
    const change = settingChange(t, "entryFee", text);
    assert.equal(change.kind, "save", text);
    if (change.kind === "save") {
      assert.equal(change.value, value);
      assert.deepEqual({ ...change.step(t), updatedAt: 0 }, { ...updateSettings(t, { entryFee: value }), updatedAt: 0 }, "the step is updateSettings");
    }
  }
});

test("A2: an empty field or the same value is no change, as the web's field", () => {
  const t = event(3, { entryFee: 20, houseFee: 5, firstPct: 70 });
  assert.deepEqual(settingChange(t, "entryFee", "   "), { kind: "none" });
  assert.deepEqual(settingChange(t, "entryFee", "20"), { kind: "none" });
  assert.deepEqual(settingChange(t, "firstPct", "70"), { kind: "none" });
});

test("A2: a good amount saves through the open event once, and the server's copy has it", async () => {
  const p = await phone(event(3, { entryFee: 20, houseFee: 5, firstPct: 70 }));
  const change = settingChange(held(p), "houseFee", "$7");
  assert.equal(change.kind, "save");
  if (change.kind !== "save") return;
  assert.deepEqual(await p.event.apply(change.step), { ok: true });
  assert.equal(p.fake.saves().length, 1);
  assert.equal(serverCopy(p.fake, p.id).houseFee, 7);
  assert.equal(payoutsView(held(p)).payouts.house, 21);
});

test("A2: once finished, entry, cut and split are locked with the web's note; tables still change", async () => {
  const done = playDownTo(started(event(3, { entryFee: 20 }, { paid: 3, lives: 1 })), 1);
  assert.equal(done.status, "done");
  const view = payoutsView(done);
  assert.equal(view.locked, true);
  assert.equal(view.lockedNote, LOCKED_NOTE);
  assert.equal(LOCKED_NOTE, "The event is finished, so the entry, your cut and the split are locked. Undo the last result to change them.");
  assert.equal(view.newEntryNote, null);
  assert.deepEqual(
    (["entryFee", "houseFee", "firstPct", "tables"] as const).map((f) => fieldLocked(done, f)),
    [true, true, true, false],
  );
  assert.deepEqual((["entryFee", "houseFee", "firstPct", "tables"] as const).map((f) => fieldLocked(event(2), f)), [false, false, false, false]);
  // Even if a locked field's step reached apply, the engine refuses it with its own words and nothing saves.
  const p = await phone(done);
  const step = (t: Tournament) => updateSettings(t, { entryFee: 40 });
  assert.deepEqual(await p.event.apply(step), {
    ok: false,
    message: "This event is finished, so the entry, your cut and the split are locked. Undo the last result to change them",
  });
  assert.equal(p.fake.saves().length, 0);
});

test("A1: deposit to hold is the web's note only: setup only, and it takes no money", () => {
  const t = event(2);
  const view = payoutsView(t);
  assert.deepEqual(view.deposit, { on: false, canToggle: true, note: DEPOSIT_NOTE });
  assert.equal(DEPOSIT_NOTE, "Just a note for you. Runout won't ask players for a deposit or track who paid, and players don't see this.");
  const on = depositStep()(t);
  assert.equal(on.depositToHold, true);
  assert.equal(depositStep()(on).depositToHold, false);
  assert.deepEqual(payouts(on), payouts(t), "a deposit note changes no amount");
  assert.equal(payoutsView(started(event(2))).deposit.canToggle, false);
});

test("A1: a paid toggle moves Collected and Still owing exactly as payouts does", () => {
  const t = event(3, { entryFee: 20, houseFee: 5 });
  const after = setPaid(t, idOf(t, "Bo"), true);
  assert.deepEqual(payoutsView(after).lines[2], { label: "Collected so far (1 of 3)", amount: 20 });
  assert.equal(payoutsView(after).owingNote, "Still owing: Ann, Cy");
  assert.equal(payoutsView(setPaid(setPaid(after, idOf(t, "Ann"), true), idOf(t, "Cy"), true)).owingNote, null);
});
