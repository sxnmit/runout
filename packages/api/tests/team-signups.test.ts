// Team sign-up actions against a local Postgres (PGlite) built from the real
// migrations, as the app's public role.

import test from "node:test";
import assert from "node:assert/strict";
import { addTeam, createTeamEvent, toPublic } from "@runout/domain/teams";
import { isOnTeamList, requestToTeam, type TeamSignupInput } from "@runout/domain/team-signup";
import { loadEvent, loadTeamRequests, registerTeam, saveEvent, setTeamRequestStatus, setTeamSignup, teamSignupInfo, type Db, type Result } from "../src/index.ts";
import { localDb } from "../src/testing.ts";

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`expected success, got ${result.reason}: ${result.error}`);
  return result.value;
}

function refused<T>(result: Result<T>, reason: string, message: RegExp) {
  assert.equal(result.ok, false, "expected a refusal");
  if (result.ok) return;
  assert.equal(result.reason, reason, result.error);
  assert.match(result.error, message);
}

const KEY = "k".repeat(24);

const team = (teamName: string, captainPhone: string, over: Partial<TeamSignupInput> = {}): TeamSignupInput => ({
  teamName,
  captainName: "Marcus T.",
  captainPhone,
  email: "",
  players: [
    { name: `${teamName} 1`, sl: 3 },
    { name: `${teamName} 2`, sl: 5 },
    { name: `${teamName} 3`, sl: 7 },
  ],
  ...over,
});

test("a captain registers from the link, and the director adds the team to the event", async () => {
  const { db, pg } = await localDb();
  const e = createTeamEvent({ name: "Triple Threat Toledo", teamSize: 3, slCap: 16, maxTeams: 8 });
  value(await saveEvent(db, { id: e.id, key: KEY, event: e, baseRev: 0 }));
  const ref = { id: e.id, key: KEY };

  assert.equal(value(await teamSignupInfo(db, ref)), null, "no sign-ups until the director opens them");
  refused(await registerTeam(db, { id: e.id, team: team("Rail Birds", "416-555-0101") }), "refused", /^Sign-ups are not open for this event\.$/);
  assert.equal(value(await setTeamSignup(db, { ...ref, open: true })).open, true);

  assert.deepEqual(value(await registerTeam(db, { id: e.id, team: team(" Rail Birds ", " 416-555-0101 ", { email: "cap@example.com" }) })), { status: "requested" });
  assert.deepEqual(value(await registerTeam(db, { id: e.id, team: team("Again", "+1 416 555 0101") })), { status: "listed" });
  assert.deepEqual(value(await teamSignupInfo(db, ref))?.requested, ["Rail Birds"]);

  // The director adds it with the rules in @runout/domain, saves, and marks it added.
  const [request] = value(await loadTeamRequests(db, ref)).requests;
  assert.deepEqual([request.teamName, request.phone, request.email, request.status], ["Rail Birds", "416-555-0101", "cap@example.com", "new"]);
  const loaded = value(await loadEvent(db, ref));
  if (!("teams" in loaded.event)) return assert.fail("expected a team event");
  const added = addTeam(loaded.event, requestToTeam(request));
  value(await saveEvent(db, { ...ref, event: added, baseRev: loaded.rev }));
  value(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "added" }));
  assert.ok(isOnTeamList(added, request));
  assert.deepEqual(value(await teamSignupInfo(db, ref))?.requested, []);
  // The public copy shows the team, never the captain's phone or email.
  assert.ok(!JSON.stringify(toPublic(added)).includes("555"));
  await pg.close();
});

test("the server refuses what the form would, in plain words", async () => {
  const { db, pg } = await localDb();
  const e = addTeam(createTeamEvent({ teamSize: 3, slCap: 16 }), { name: "Dead Stroke", players: team("Dead", "").players });
  value(await saveEvent(db, { id: e.id, key: KEY, event: e, baseRev: 0 }));
  value(await setTeamSignup(db, { id: e.id, key: KEY, open: true }));
  const over = team("Strong", "416-555-0101", { players: [{ name: "A", sl: 6 }, { name: "B", sl: 6 }, { name: "C", sl: 7 }] });
  refused(await registerTeam(db, { id: e.id, team: over }), "refused", /^Combined skill level is 19\. The cap is 16\.$/);
  refused(await registerTeam(db, { id: e.id, team: team("Short", "416-555-0101", { players: [{ name: "A", sl: 3 }] }) }), "refused", /^A team needs exactly 3 players\.$/);
  refused(await registerTeam(db, { id: e.id, team: team("dead stroke", "416-555-0101") }), "refused", /^Another team already has that name\.$/);
  value(await setTeamSignup(db, { id: e.id, key: KEY, open: false }));
  refused(await registerTeam(db, { id: e.id, team: team("Rail Birds", "416-555-0101") }), "refused", /^Sign-ups are closed\.$/);
  refused(await setTeamRequestStatus(db, { id: e.id, key: KEY, requestId: crypto.randomUUID(), status: "added" }), "not-found", /no such team request/);
  refused(await loadTeamRequests(db, { id: e.id, key: "x".repeat(24) }), "not-allowed", /not the director key/);
  await pg.close();
});

test("the director declines and restores a request, and a taken player is refused in plain words", async () => {
  const { db, pg } = await localDb();
  const e = addTeam(createTeamEvent({ teamSize: 3, slCap: 16 }), { name: "Dead Stroke", players: team("Dead", "").players });
  value(await saveEvent(db, { id: e.id, key: KEY, event: e, baseRev: 0 }));
  const ref = { id: e.id, key: KEY };
  value(await setTeamSignup(db, { ...ref, open: true }));

  refused(await registerTeam(db, { id: e.id, team: team("Rail Birds", "416-555-0101", { players: [{ name: "dead 2", sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }] }) }), "refused", /^Dead 2 is already on Dead Stroke\.$/);
  value(await registerTeam(db, { id: e.id, team: team("Rail Birds", "416-555-0101") }));
  const [request] = value(await loadTeamRequests(db, ref)).requests;

  value(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "declined" }));
  refused(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "added" }), "refused", /^Restore this request before adding the team\.$/);
  value(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "new" }));
  assert.deepEqual(value(await teamSignupInfo(db, ref))?.requested, ["Rail Birds"]);
  value(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "added" }));
  refused(await setTeamRequestStatus(db, { ...ref, requestId: request.id, status: "new" }), "refused", /^This team is already on your team list\./);
  await pg.close();
});

test("bad team sign-up input is caught before anything is sent", async () => {
  const untouched: Db = {
    rpc: () => assert.fail("nothing should reach the database"),
    publicEvent: () => assert.fail("nothing should reach the database"),
  };
  const ref = { id: "event001", key: "k".repeat(24) };
  refused(await registerTeam(untouched, { id: "BAD ID", team: team("Rail Birds", "416-555-0101") }), "not-found", /no event/);
  refused(await registerTeam(untouched, { id: ref.id, team: team("", "call me") }), "invalid", /^Enter your team's name\. That does not look like a phone number\.$/);
  refused(await registerTeam(untouched, { id: ref.id, team: { teamName: "Rail Birds" } as never }), "invalid", /A team sign-up needs/);
  refused(await registerTeam(untouched, { id: ref.id, team: team("Rail Birds", "416-555-0101", { players: [{ name: "A", sl: "3" }] as never }) }), "invalid", /A team sign-up needs/);
  refused(await setTeamSignup(untouched, { ...ref, open: "yes" as never }), "invalid", /whether sign-ups are open/);
  refused(await setTeamRequestStatus(untouched, { ...ref, requestId: "abc", status: "added" }), "not-found", /no such team request/);
  refused(await setTeamRequestStatus(untouched, { ...ref, requestId: crypto.randomUUID(), status: "maybe" as never }), "invalid", /new, added or declined/);
  refused(await loadTeamRequests(untouched, { id: ref.id, key: "short" }), "not-allowed", /not the director key/);
  assert.deepEqual(await teamSignupInfo(untouched, { id: "BAD ID" }), { ok: true, value: null });
});
