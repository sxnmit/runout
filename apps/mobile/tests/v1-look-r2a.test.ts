// v1 look review 2 (Dec 24), director screens: the payouts card adds up (entries less your cut is
// the prize money the places share), and the Players, Round and events list screens use the v1
// pieces. Screens can't render in Node, so the tsx checks read the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { endEarly } from "@runout/domain/engine";
import { payoutsView } from "../components/director/payouts/payouts-view.ts";
import { event, playDownTo, started } from "./dms5-fixtures.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

test("payouts: the pot, the cut and the prizes add up on the card", () => {
  // The review's case: 6 x $20 with a $5 cut is $120 of entries, $30 cut, $90 shared as $63 and $27.
  const v = payoutsView(event(6, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 6 }));
  assert.deepEqual(v.prizeMoney, { amount: 90, from: "$120 entries \u2212 $30 your cut" });
  assert.equal(v.pot - v.payouts.house, v.prizeMoney.amount);
  assert.equal((v.places ?? []).reduce((sum, p) => sum + p.amount, 0), v.prizeMoney.amount);
});

test("payouts: no cut says so, and an early split shares the same prize money", () => {
  assert.deepEqual(payoutsView(event(3, { entryFee: 25, houseFee: 0, firstPct: 70 })).prizeMoney, { amount: 75, from: "$75 entries, no cut" });
  const t = endEarly(playDownTo(started(event(6, { entryFee: 20, houseFee: 5, firstPct: 70 }, { paid: 6 })), 3), "Closing time");
  const v = payoutsView(t);
  assert.ok(v.split);
  assert.equal(v.prizeMoney.amount, v.payouts.prize);
  assert.ok(v.split.each * v.payouts.split!.players.length + v.payouts.split!.leftover === v.prizeMoney.amount);
});

test("payouts screen: the card's head is the prize money and its sum, not the entries as a 'prize pot'", () => {
  const src = read("app/director/[id]/payouts.tsx");
  assert.ok(src.includes("view.prizeMoney.amount") && src.includes("view.prizeMoney.from"));
  assert.equal(src.includes("Prize pot"), false);
});

test("round screen: the live view's match rows in one list card, free tables on one quiet row", () => {
  const src = read("app/director/[id]/round.tsx");
  for (const name of ["TableTile", "ListCard", "FreeTablesRow", "BallLives"]) assert.ok(src.includes(name), name);
  assert.equal(src.includes("function TableCard("), false, "no narrow grid of boxed tables");
});

test("players screen: one list card, lives as balls in a stepper, Remove a quiet trash icon until its confirm", () => {
  const src = read("app/director/[id]/players.tsx");
  for (const name of ["ListCard", "BallLives", "Trash2", "StepButton"]) assert.ok(src.includes(name), name);
  // Filled red only inside the confirm ("Yes, remove"), never on the row.
  assert.equal(src.match(/variant="destructive"/g)?.length, 1);
});

test("Start and Open are raised and quiet until they can be pressed, never the dimmed yellow", () => {
  for (const file of ["app/director/[id]/players.tsx", "app/director/[id]/round.tsx"]) {
    const src = read(file);
    assert.ok(src.includes('variant={ready ? "default" : "secondary"}'), file);
  }
  assert.ok(read("app/director/index.tsx").includes('variant={canOpen ? "default" : "secondary"}'));
});

test("director tabs and manage: no filled yellow tab, Delete is an outline until its confirm", () => {
  const layout = read("app/director/[id]/_layout.tsx");
  assert.equal(layout.includes('open && "bg-primary"'), false);
  assert.ok(layout.includes("bg-raised p-1"));
  const manage = read("app/director/[id]/manage.tsx");
  assert.equal(manage.includes('variant={item.danger ? "destructive"'), false);
});
