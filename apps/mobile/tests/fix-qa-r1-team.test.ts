// Director QA round 1, F16 on team events: a deposit above the team fee is refused with a reason
// instead of quietly saved as the fee, and the Money tab says "1 team".
import test from "node:test";
import assert from "node:assert/strict";
import { depositProblem, numberChange, teamMoneyView } from "../components/director/team/team-view.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";

test("a deposit above the team fee is refused with the fee in the words", () => {
  const e = teamEvent({ teamFee: 180, deposit: 100 });
  assert.deepEqual(numberChange(e, "deposit", "500"), { kind: "error", error: "A deposit can't be more than the team fee ($180)" });
  assert.equal(depositProblem(e, 180), null, "the fee itself is fine");
  assert.equal(numberChange(e, "deposit", "180").kind, "save");
  // Typos still get parseWhole's words, and an emptied field is still no change.
  assert.deepEqual(numberChange(e, "deposit", "12.50"), { kind: "error", error: "Whole dollars only, like 20" });
  assert.deepEqual(numberChange(e, "deposit", ""), { kind: "none" });
});

test("the Money tab says '1 team' for one team with a spot", () => {
  const e = withTeams(teamEvent({ teamFee: 180, deposit: 100 }), ["Breakers"], [180]);
  assert.equal(teamMoneyView(e).lines[0].label, "1 team \u00d7 $180");
});
