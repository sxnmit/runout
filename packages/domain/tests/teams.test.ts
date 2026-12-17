import test from "node:test";
import assert from "node:assert/strict";
import {
  addTeam,
  createTeamEvent,
  money,
  recordPayment,
  removeTeam,
  securedTeams,
  setWithdrawn,
  teamStatus,
  toPublic,
  updateEvent,
  updateTeam,
  validateTeam,
  type TeamEvent,
} from "../src/teams.ts";

const trio = (prefix: string, sls = [3, 5, 7]) => sls.map((sl, i) => ({ name: `${prefix}${i + 1}`, sl }));
const base = () => createTeamEvent({ name: "Triple Threat", teamFee: 180, deposit: 100, maxTeams: 24, slCap: 16, otherCosts: 600 });

test("skill level cap and roster size are enforced", () => {
  const e = base();
  assert.deepEqual(validateTeam(e, { name: "Ok", players: trio("a", [4, 5, 7]) }), []);
  assert.match(validateTeam(e, { name: "Over", players: trio("b", [5, 5, 7]) })[0], /cap is 16/);
  assert.match(validateTeam(e, { name: "Short", players: trio("c").slice(0, 2) })[0], /exactly 3/);
  assert.match(validateTeam(e, { name: "", players: trio("d") })[0], /name/);
  assert.throws(() => addTeam(e, { name: "Bad SL", players: [{ name: "x", sl: 0 }, { name: "y", sl: 5 }, { name: "z", sl: 5 }] }));
});

test("duplicate team names and players are caught", () => {
  let e = base();
  e = addTeam(e, { name: "Rail Birds", players: trio("a") });
  assert.throws(() => addTeam(e, { name: "rail birds ", players: trio("b") }), /already has that name/);
  assert.throws(() => addTeam(e, { name: "Other", players: [{ name: "A1", sl: 3 }, { name: "q", sl: 4 }, { name: "r", sl: 4 }] }), /already on Rail Birds/);
  assert.throws(() => addTeam(e, { name: "Twins", players: [{ name: "Sam", sl: 3 }, { name: "sam", sl: 4 }, { name: "r", sl: 4 }] }), /listed twice/);
  // Editing a team does not collide with itself.
  const id = e.teams[0].id;
  e = updateTeam(e, id, { name: "Rail Birds", players: trio("a", [3, 5, 8]) });
  assert.equal(e.teams[0].players[2].sl, 8);
});

test("deposits secure spots and the cap holds", () => {
  let e: TeamEvent = createTeamEvent({ teamFee: 180, deposit: 100, maxTeams: 2, slCap: 16 });
  e = addTeam(e, { name: "A", players: trio("a") }, 100);
  e = addTeam(e, { name: "B", players: trio("b") });
  e = addTeam(e, { name: "C", players: trio("c") }, 180);
  assert.equal(securedTeams(e).length, 2);
  assert.equal(teamStatus(e, e.teams[0]), "deposit");
  assert.equal(teamStatus(e, e.teams[1]), "pending");
  assert.equal(teamStatus(e, e.teams[2]), "paid");
  const b = e.teams[1].id;
  assert.throws(() => recordPayment(e, b, 100), /spots are taken/);
  e = recordPayment(e, b, 50); // partial money does not secure a spot
  assert.equal(securedTeams(e).length, 2);
  assert.throws(() => recordPayment(e, e.teams[0].id, 100), /more than/);
  assert.throws(() => recordPayment(e, b, -60), /below/);
  // A withdrawal frees the spot for the waiting team.
  e = setWithdrawn(e, e.teams[0].id, true);
  e = recordPayment(e, b, 50);
  assert.equal(securedTeams(e).length, 2);
  assert.throws(() => setWithdrawn(e, e.teams[0].id, false), /spots are taken/);
  assert.throws(() => removeTeam(e, e.teams[0].id), /Withdraw/);
});

test("money matches the poster maths", () => {
  let e = base();
  for (let i = 0; i < 24; i++) e = addTeam(e, { name: `T${i}`, players: trio(`t${i}-`) }, i < 10 ? 180 : 100);
  const m = money(e);
  assert.equal(m.secured, 24);
  assert.equal(m.spotsLeft, 0);
  assert.equal(m.committed, 4320);
  assert.equal(m.collected, 10 * 180 + 14 * 100);
  assert.equal(m.outstanding, 14 * 80);
  assert.equal(m.prizeTotal, 2500);
  assert.equal(m.margin, 4320 - 2500 - 600);
  assert.equal(m.breakEvenTeams, 18); // ceil(3100 / 180)
  assert.equal(m.owing.length, 14);
});

test("the public copy carries no private fields", () => {
  let e = base();
  e = addTeam(e, { name: "A", captain: "Cap Secret", contact: "555-0100", notes: "owes me", players: trio("a") }, 100);
  e = addTeam(e, { name: "Gone", players: trio("g") });
  e = setWithdrawn(e, e.teams[1].id, true);
  const pub = toPublic(e);
  const text = JSON.stringify(pub);
  for (const secret of ["Cap Secret", "555-0100", "owes me", "paid", "otherCosts", "Gone"]) {
    assert.ok(!text.includes(secret), `public copy leaks ${secret}`);
  }
  assert.equal(pub.teams.length, 1);
  assert.equal(pub.teams[0].secured, true);
});

test("settings changes cannot overfill the event", () => {
  let e = createTeamEvent({ teamFee: 180, deposit: 100, maxTeams: 3, slCap: 16 });
  e = addTeam(e, { name: "A", players: trio("a") }, 100);
  e = addTeam(e, { name: "B", players: trio("b") }, 100);
  e = addTeam(e, { name: "C", players: trio("c") }, 50);
  assert.throws(() => updateEvent(e, { maxTeams: 2, deposit: 50 }), /3 teams holding 2 spots/);
  e = updateEvent(e, { deposit: 50 }); // C now qualifies and there is room for it
  assert.equal(securedTeams(e).length, 3);
  assert.throws(() => updateEvent(e, { maxTeams: 2 }), /3 teams holding 2 spots/);
  // Values are cleaned up: deposit can never exceed the fee, numbers stay whole.
  e = updateEvent(e, { teamFee: 40.4, deposit: 500 });
  assert.equal(e.teamFee, 40);
  assert.equal(e.deposit, 40);
});

test("an amount that is not a number keeps what it was, never becomes $0", () => {
  const e = base();
  const next = updateEvent(e, { teamFee: Number.NaN, otherCosts: Number.NaN, prizes: [Number.NaN, 800, 300] });
  assert.equal(next.teamFee, 180);
  assert.equal(next.otherCosts, 600);
  assert.deepEqual(next.prizes, [1500, 800, 300]);
});
