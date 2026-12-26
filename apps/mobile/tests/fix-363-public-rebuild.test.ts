// PR 363 review minor 1: a stored public team copy is rebuilt team by team, so a field the public
// copy should never carry (a captain's phone, a note, a payment) can't reach the page even if a
// broken or older copy has one. Spreading the whole team object must fail this test.

import test from "node:test";
import assert from "node:assert/strict";
import { toPublic } from "@runout/domain/teams";
import { readTeamPage } from "../lib/team-signup.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";

test("a public copy's teams keep only id, name, players (name, sl) and secured", () => {
  const e = withTeams(teamEvent(), ["Breakers", "Rail Birds"], [100, 0]);
  const pub = JSON.parse(JSON.stringify(toPublic(e))) as Record<string, unknown> & { teams: Record<string, unknown>[] };
  pub.teams = pub.teams.map((t) => ({
    ...t,
    captainPhone: "905-555-0199",
    note: "Pays at the door",
    paid: 100,
    players: (t.players as Record<string, unknown>[]).map((p) => ({ ...p, phone: "905-555-0188" })),
  }));
  pub.secret = "not a public field";
  const page = readTeamPage(pub);
  assert.ok(page);
  assert.deepEqual(page, toPublic(e));
  for (const t of page.teams) {
    assert.deepEqual(Object.keys(t).sort(), ["id", "name", "players", "secured"]);
    for (const p of t.players) assert.deepEqual(Object.keys(p).sort(), ["name", "sl"]);
  }
  const text = JSON.stringify(page);
  for (const leak of ["905-555-0199", "905-555-0188", "Pays at the door", "not a public field"]) assert.equal(text.includes(leak), false, leak);
});

test("a public team with a bad shape is dropped, and secured is true only when it is exactly true", () => {
  const e = withTeams(teamEvent(), ["Breakers"], [0]);
  const pub = JSON.parse(JSON.stringify(toPublic(e))) as Record<string, unknown> & { teams: unknown[] };
  pub.teams = [{ ...(pub.teams[0] as object), secured: "yes" }, { id: 7, name: "Bad id", players: [] }, null];
  const page = readTeamPage(pub);
  assert.ok(page);
  assert.equal(page.teams.length, 1);
  assert.equal(page.teams[0].secured, false);
});
