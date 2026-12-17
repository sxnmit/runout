import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addPlayer, createTournament, currentMatches, payouts, reportWinner, setPaid, start, toPublic, updateSettings, type Tournament } from "@runout/domain/engine";
import { directorPot, publicPot } from "../lib/pot.ts";

// #178 UI QA: after an entry change the director's header said "$150 pot"
// while Payouts on the same screen said "Entries (3 players) $90". The header
// counted players x the current entry; Payouts counts what each paid player
// paid plus the current entry for each player still owing. One number now.

function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** The UI QA night: $20 entry, $5 cut, Ann and Ben paid, Cy not yet, then the entry goes to $50. */
function feeChanged(rng = rngFrom(3)): Tournament {
  let t = createTournament({ entryFee: 20, houseFee: 5, firstPct: 70 }, rng);
  for (const [name, paid] of [["Ann", true], ["Ben", true], ["Cy", false]] as const) t = addPlayer(t, { name, lives: 1, paid }, rng);
  return updateSettings(t, { entryFee: 50 });
}

const id = (t: Tournament, name: string) => t.players.find((p) => p.name === name)!.id;

test("before any entry change the director's and the public pot agree", () => {
  let t = createTournament({ entryFee: 20, houseFee: 5 }, rngFrom(1));
  for (const name of ["Ann", "Ben", "Cy"]) t = addPlayer(t, { name, lives: 1, paid: name !== "Cy" }, rngFrom(1));
  assert.equal(directorPot(t), 60);
  assert.equal(publicPot(toPublic(t)), 60);
  assert.equal(directorPot(t), payouts(t).expected);
});

test("after an entry change the director's pot is Payouts' Entries total, not players x the new entry", () => {
  let t = feeChanged();
  // $40 paid at $20 + Cy owing $50.
  assert.equal(directorPot(t), 90);
  assert.equal(directorPot(t), payouts(t).expected);
  assert.notEqual(directorPot(t), t.players.length * t.entryFee);

  // Cy pays at the new entry: still $90, and it equals what was collected.
  t = setPaid(t, id(t, "Cy"), true);
  assert.equal(directorPot(t), 90);
  assert.equal(directorPot(t), payouts(t).collected);

  // Played to the end, the header still reads the night's record.
  const rng = rngFrom(5);
  t = start(t, rng);
  while (t.status === "running") {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    assert.ok(m, "a match is on a table");
    t = reportWinner(t, m.id, m.a, rng);
  }
  assert.equal(directorPot(t), 90);
  assert.equal(directorPot(t), payouts(t).expected);
  // Through a save and reload the paid amounts come back, so does the figure.
  assert.equal(directorPot(JSON.parse(JSON.stringify(t)) as Tournament), 90);
});

test("the public pot keeps counting every player at the current entry, since payments are private", () => {
  const t = feeChanged();
  const pub = toPublic(t);
  assert.equal(publicPot(pub), 150);
  assert.ok(pub.players.every((p) => !("paidAmount" in p) && !("paid" in p)));
});

test("the director's screen gives its header the director's pot", () => {
  // The header is shared with the public screens, where it falls back to publicPot.
  const director = readFileSync(new URL("../components/director.tsx", import.meta.url), "utf8");
  const heads = director.match(/<RoundHead\b[^>]*\/>/g) ?? [];
  assert.ok(heads.length > 0, "director.tsx renders RoundHead");
  for (const h of heads) assert.match(h, /\bpot=\{directorPot\(t\)\}/, `${h} passes the director's pot`);
  const ui = readFileSync(new URL("../components/ui.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ui, /players\.length \* t\.entryFee/, "ui.tsx works out no pot of its own");
});
