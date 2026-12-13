import test from "node:test";
import assert from "node:assert/strict";
import { addTeam, createTeamEvent, setWithdrawn, teamStatus, toPublic } from "../src/teams.ts";
import { checkTeamSignup, isOnTeamList, requestToTeam, type TeamRequest, type TeamSignupInput } from "../src/team-signup.ts";

const rules = { teamSize: 3, slCap: 16 };

const input = (over: Partial<TeamSignupInput> = {}): TeamSignupInput => ({
  teamName: "Rail Birds",
  captainName: "Marcus T.",
  captainPhone: "416-555-0101",
  email: "",
  players: [
    { name: "Marcus T.", sl: 3 },
    { name: "Priya S.", sl: 5 },
    { name: "Dev K.", sl: 7 },
  ],
  ...over,
});

const request = (over: Partial<TeamRequest> = {}): TeamRequest => ({
  id: "r1",
  teamName: "Rail Birds",
  captainName: "Marcus T.",
  phone: "416-555-0101",
  email: "marcus@example.com",
  players: input().players,
  waitlist: false,
  status: "new",
  at: 1,
  ...over,
});

test("a complete team within the cap is a valid request", () => {
  assert.deepEqual(checkTeamSignup(input(), rules), []);
  assert.deepEqual(checkTeamSignup(input({ email: " marcus@example.com ", captainPhone: " +1 (416) 555-0101 " }), rules), []);
});

test("every required field is asked for in plain words", () => {
  const blank = input({ teamName: " ", captainName: "", captainPhone: "", players: input().players.map((p) => ({ ...p, name: "" })) });
  assert.deepEqual(checkTeamSignup(blank, rules), [
    "Enter your team's name",
    "Enter the captain's name",
    "Enter the captain's phone number so the host can reach you",
    "Player 1 needs a name",
    "Player 2 needs a name",
    "Player 3 needs a name",
  ]);
  assert.deepEqual(checkTeamSignup(input({ captainPhone: "call me", email: "nope" }), rules), [
    "That does not look like a phone number",
    "That does not look like an email address",
  ]);
  assert.deepEqual(checkTeamSignup(input({ teamName: "x".repeat(61) }), rules), ["That team name is too long"]);
});

test("the team size, skill levels and the cap are the event's", () => {
  assert.deepEqual(checkTeamSignup(input({ players: input().players.slice(0, 2) }), rules), ["A team needs exactly 3 players"]);
  const over = input({ players: [{ name: "A", sl: 6 }, { name: "B", sl: 6 }, { name: "C", sl: 7 }] });
  assert.deepEqual(checkTeamSignup(over, rules), ["Combined skill level is 19. The cap is 16"]);
  // A 4-player event with a higher cap takes the same players plus one.
  assert.deepEqual(checkTeamSignup(input({ players: [...over.players, { name: "D", sl: 2 }] }), { teamSize: 4, slCap: 23 }), []);
  const badSl = input({ players: [{ name: "A", sl: 0 }, { name: "B", sl: 4.5 }, { name: "C", sl: NaN }] });
  assert.deepEqual(checkTeamSignup(badSl, rules), [
    "Player 1 needs a skill level from 1 to 9",
    "Player 2 needs a skill level from 1 to 9",
    "Player 3 needs a skill level from 1 to 9",
  ]);
  assert.deepEqual(checkTeamSignup(input({ players: [{ name: "Ann", sl: 3 }, { name: " ann ", sl: 3 }, { name: "Ben", sl: 3 }] }), rules), ["ann is listed twice"]);
});

test("without the event's rules, size and cap are left to the database", () => {
  const over = input({ players: [{ name: "A", sl: 9 }, { name: "B", sl: 9 }] });
  assert.deepEqual(checkTeamSignup(over, null), []);
});

test("an added request becomes a team waiting on its deposit, and its contact stays private", () => {
  const e = createTeamEvent({ name: "Triple Threat", teamFee: 180, deposit: 100, slCap: 16, teamSize: 3 });
  const added = addTeam(e, requestToTeam(request()));
  const [team] = added.teams;
  assert.deepEqual([team.name, team.captain, team.contact, team.paid], ["Rail Birds", "Marcus T.", "416-555-0101 · marcus@example.com", 0]);
  assert.equal(teamStatus(added, team), "pending");
  const shown = JSON.stringify(toPublic(added));
  for (const secret of ["555", "marcus@example.com"]) {
    assert.ok(!shown.includes(secret), `the public copy leaks ${secret}`);
  }
  assert.equal(requestToTeam(request({ email: null })).contact, "416-555-0101");
});

test("a request already on the team list is recognised, and a withdrawn team is not", () => {
  const e = createTeamEvent({ teamSize: 3, slCap: 16 });
  assert.equal(isOnTeamList(e, request()), false);
  const added = addTeam(e, requestToTeam(request()));
  assert.equal(isOnTeamList(added, request({ teamName: " rail birds " })), true);
  // Same name, different players: a different team.
  assert.equal(isOnTeamList(added, request({ players: [{ name: "X", sl: 3 }, { name: "Y", sl: 3 }, { name: "Z", sl: 3 }] })), false);
  assert.equal(isOnTeamList(setWithdrawn(added, added.teams[0].id, true), request()), false);
});
