import test from "node:test";
import assert from "node:assert/strict";
import { addTeam, createTeamEvent, setWithdrawn, teamStatus, toPublic } from "../src/teams.ts";
import {
  checkTeamSignup,
  cleanName,
  hasHiddenCharacters,
  isOnTeamList,
  problemField,
  requestToTeam,
  teamSignupProblems,
  type TeamRequest,
  type TeamSignupInput,
} from "../src/team-signup.ts";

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

test("names are stored with inner spaces collapsed, and hidden or control characters are refused", () => {
  assert.equal(cleanName("  Rail \t Birds\u00a0 "), "Rail Birds");
  assert.equal(cleanName("Rail\n\nBirds"), "Rail Birds");
  for (const hidden of ["\u202e", "\u2066", "\u200f", "\u0007", "\u200b", "\ufeff", "\u0085"]) {
    assert.equal(hasHiddenCharacters(`Rail${hidden}Birds`), true, `U+${hidden.charCodeAt(0).toString(16)} is let through`);
  }
  // Accents, emoji and other scripts are ordinary names.
  for (const fine of ["Les Bérets", "8 Ball 🎱", "Équipe Ñ", "斯诺克"]) assert.equal(hasHiddenCharacters(fine), false, fine);

  assert.deepEqual(checkTeamSignup(input({ teamName: "Rail\u202eBirds" }), rules), ["The team name has a character that can't be shown"]);
  assert.deepEqual(checkTeamSignup(input({ captainName: "Marcus\u0000" }), rules), ["The captain's name has a character that can't be shown"]);
  assert.deepEqual(checkTeamSignup(input({ players: [{ name: "Ann\u2067", sl: 3 }, ...input().players.slice(1)] }), rules), [
    "Player 1's name has a character that can't be shown",
  ]);
  // A name that is only spaces once collapsed is no name.
  assert.deepEqual(checkTeamSignup(input({ teamName: "\u3000 \t" }), rules), ["Enter your team's name"]);
});

test("a team name or player already taken is refused, ignoring case and extra spaces", () => {
  const board = [{ name: "Dead Stroke", players: [{ name: "Nina P." }, { name: "Chris D." }, { name: "Omar H." }] }];
  // Teams asking are known on the public page by name only.
  const asking = [{ name: "Cue Crew", players: [] }];
  assert.deepEqual(checkTeamSignup(input(), rules, [...board, ...asking]), []);
  assert.deepEqual(checkTeamSignup(input({ teamName: " dead   STROKE " }), rules, board), ["Another team already has that name"]);
  assert.deepEqual(checkTeamSignup(input({ teamName: "cue crew" }), rules, asking), ["Another team already has that name"]);
  const withNina = input({ players: [{ name: "Marcus T.", sl: 3 }, { name: "  nina   p. ", sl: 5 }, { name: "Dev K.", sl: 7 }] });
  assert.deepEqual(checkTeamSignup(withNina, rules, board), ["nina p. is already on Dead Stroke"]);
});

test("each problem is tied to the field it belongs to", () => {
  const bad = input({
    teamName: "",
    captainPhone: "nope",
    players: [
      { name: "Ann", sl: 3 },
      { name: "", sl: 12 },
      { name: "ann", sl: 9 },
    ],
  });
  assert.deepEqual(
    teamSignupProblems(bad, rules).map((p) => p.field),
    ["teamName", "captainPhone", "player-2-name", "player-2-sl", "player-3-name", "slTotal"],
  );
  assert.equal(teamSignupProblems(input({ players: input().players.slice(0, 2) }), rules)[0].field, null);
});

test("a refusal from the database points at the field it is about", () => {
  const sent = input({ players: [{ name: "Ann Lee", sl: 3 }, { name: "Ben", sl: 3 }, { name: "ann lee", sl: 3 }] });
  const cases: [string, string | null][] = [
    ["Another team already has that name.", "teamName"],
    ["Enter your team's name.", "teamName"],
    ["The team name has a character that can't be shown.", "teamName"],
    ["Enter the captain's name.", "captainName"],
    ["Enter a phone number the host can reach the captain on.", "captainPhone"],
    ["That does not look like an email address.", "email"],
    ["Player 2 needs a name.", "player-2-name"],
    ["Player 3's name is too long.", "player-3-name"],
    ["Player 1 needs a skill level from 1 to 9.", "player-1-sl"],
    ["Combined skill level is 19. The cap is 16.", "slTotal"],
    ["Ann lee is already on Dead Stroke.", "player-1-name"],
    ["Ann lee is listed twice.", "player-3-name"],
    ["Sign-ups are closed.", null],
    ["This event has reached its sign-up limit.", null],
  ];
  for (const [message, field] of cases) assert.equal(problemField(message, sent), field, message);
  // A player whose name looks like another field's word is still the player.
  const phoney = input({ players: [{ name: "Phone Booth", sl: 3 }, ...input().players.slice(1)] });
  assert.equal(problemField("Phone Booth is already on Dead Stroke.", phoney), "player-1-name");
});

test("a team on the list is recognised whatever spacing the director typed", () => {
  const e = addTeam(createTeamEvent({ teamSize: 3, slCap: 16 }), { name: "Rail  Birds", players: input().players });
  assert.equal(isOnTeamList(e, request()), true);
});
