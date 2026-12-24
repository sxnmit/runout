// Team sign-up (0226_team_signups.sql) on a real Postgres engine: captains ask
// for a spot from the public page, and only the director sees their phone.

import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { addTeam, createTeamEvent, recordPayment, setWithdrawn, toPublic, type TeamEvent } from "@runout/domain/teams";
import { cancelEvent, reopenEvent } from "@runout/domain/lifecycle";
import { MIGRATION, freshDatabase } from "../src/local.ts";

const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);

type Player = { name: string; sl: number };
type Info = { open: boolean; name: string; date: string; spotsLeft: number; requested: string[] } | null;
type Request = {
  id: string;
  teamName: string;
  captainName: string;
  phone: string;
  email: string | null;
  players: Player[];
  waitlist: boolean;
  status: string;
};

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

/** Saves the event as the director's app does: the public copy in the open, the full copy behind the key. */
async function save(db: PGlite, e: TeamEvent, baseRev: number | null) {
  const { rows } = await db.query<{ r: { status: string; rev: number } }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
    e.id,
    KEY,
    JSON.stringify(toPublic(e)),
    JSON.stringify(e),
    baseRev,
  ]);
  return rows[0].r;
}

/** A team event in the database with sign-ups set as given. */
async function teamEvent(db: PGlite, id: string, over: Partial<TeamEvent> = {}, open = true) {
  const e: TeamEvent = { ...createTeamEvent({ name: "Triple Threat", date: "2026-12-19", teamSize: 3, slCap: 16, maxTeams: 4 }), id, ...over };
  await save(db, e, 0);
  await db.query("select public.set_team_signup($1, $2, $3)", [id, KEY, open]);
  return e;
}

const trio = (prefix: string, sls = [3, 5, 7]): Player[] => sls.map((sl, i) => ({ name: `${prefix} ${i + 1}`, sl }));

const register = async (db: PGlite, id: string, team: string, phone: string, players: unknown = trio(team), email: string | null = null, captain = "Captain") =>
  (
    await db.query<{ r: { status: string } }>("select public.register_team($1, $2, $3, $4, $5, $6) as r", [
      id,
      team,
      captain,
      phone,
      email,
      JSON.stringify(players),
    ])
  ).rows[0].r;

const info = async (db: PGlite, id: string) => (await db.query<{ i: Info }>("select public.team_signup_info($1) as i", [id])).rows[0].i;
const requests = async (db: PGlite, id: string, key = KEY) =>
  (await db.query<{ r: { open: boolean; requests: Request[] } }>("select public.load_team_requests($1, $2) as r", [id, key])).rows[0].r;
const setStatus = (db: PGlite, id: string, requestId: string, status: string, key = KEY) =>
  db.query("select public.set_team_request_status($1, $2, $3, $4)", [id, key, requestId, status]);

test("a captain registers a team while sign-ups are open, and the director sees it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu01";
  await teamEvent(db, id);

  assert.deepEqual(await register(db, id, "Rail Birds", "(416) 555-0101", trio("Rail Birds"), "cap@example.com", "Marcus T."), { status: "requested" });
  assert.deepEqual(await info(db, id), { open: true, name: "Triple Threat", date: "2026-12-19", spotsLeft: 4, requested: ["Rail Birds"] });

  const { open, requests: list } = await requests(db, id);
  assert.equal(open, true);
  assert.deepEqual(
    list.map((r) => [r.teamName, r.captainName, r.phone, r.email, r.players, r.waitlist, r.status]),
    [["Rail Birds", "Marcus T.", "(416) 555-0101", "cap@example.com", trio("Rail Birds"), false, "new"]],
  );

  // Added or declined, a team drops off the public list of teams waiting for the host.
  await setStatus(db, id, list[0].id, "added");
  assert.deepEqual((await info(db, id))?.requested, []);
  assert.equal((await requests(db, id)).requests[0].status, "added");
  await db.close();
});

test("closed, never opened, single-player and missing events take no team sign-ups", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await teamEvent(db, "teamsu02", {}, false);
  await refuses(() => register(db, "teamsu02", "Rail Birds", "416-555-0101"), /^sign-ups are closed$/);
  assert.equal((await info(db, "teamsu02"))?.open, false);

  // A team event the director never opened sign-ups for.
  await save(db, { ...createTeamEvent({ teamSize: 3 }), id: "teamsu03" }, 0);
  await refuses(() => register(db, "teamsu03", "Rail Birds", "416-555-0101"), /not open for this event/);
  assert.equal(await info(db, "teamsu03"), null);

  // A lives tournament cannot be given team sign-ups.
  await db.query("select public.save_tournament($1, $2, $3, null, 0)", ["lives001", KEY, JSON.stringify({ id: "lives001", status: "setup" })]);
  await refuses(() => db.query("select public.set_team_signup($1, $2, true)", ["lives001", KEY]), /team sign-ups are for team events/);
  assert.equal(await info(db, "lives001"), null);

  await refuses(() => register(db, "nothere1", "Rail Birds", "416-555-0101"), /not open for this event/);
  await refuses(() => register(db, "BAD ID", "Rail Birds", "416-555-0101"), /no such event/);

  // Closing again stops new teams and keeps the list.
  await teamEvent(db, "teamsu04");
  await register(db, "teamsu04", "Rail Birds", "416-555-0101");
  await db.query("select public.set_team_signup($1, $2, false)", ["teamsu04", KEY]);
  await refuses(() => register(db, "teamsu04", "Hill Hill", "416-555-0102"), /closed/);
  assert.equal((await requests(db, "teamsu04")).requests.length, 1);
  await db.close();
});

test("every field is checked on the server, against the event's team size and skill level cap", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu05";
  await teamEvent(db, id);
  const phone = "416-555-0101";

  await refuses(() => register(db, id, "  ", phone), /team's name/);
  await refuses(() => register(db, id, "x".repeat(61), phone), /team name is too long/);
  await refuses(() => register(db, id, "Rail Birds", phone, trio("a"), null, " "), /captain's name/);
  await refuses(() => register(db, id, "Rail Birds", ""), /phone number/);
  await refuses(() => register(db, id, "Rail Birds", "call me"), /phone number/);
  await refuses(() => register(db, id, "Rail Birds", "555-0101"), /phone number/);
  await refuses(() => register(db, id, "Rail Birds", phone, trio("a"), "not an email"), /email/);

  await refuses(() => register(db, id, "Rail Birds", phone, trio("a").slice(0, 2)), /exactly 3 players/);
  await refuses(() => register(db, id, "Rail Birds", phone, [...trio("a"), { name: "d", sl: 1 }]), /exactly 3 players/);
  await refuses(() => register(db, id, "Rail Birds", phone, { name: "not a list" }), /exactly 3 players/);
  await refuses(() => register(db, id, "Rail Birds", phone, [{ name: " ", sl: 3 }, ...trio("a").slice(1)]), /player 1 needs a name/);
  await refuses(() => register(db, id, "Rail Birds", phone, [{ sl: 3 }, ...trio("a").slice(1)]), /player 1 needs a name/);
  await refuses(() => register(db, id, "Rail Birds", phone, [{ name: "x".repeat(61), sl: 3 }, ...trio("a").slice(1)]), /too long/);
  for (const sl of [0, 10, 4.5, "5", null]) {
    await refuses(() => register(db, id, "Rail Birds", phone, [{ name: "a", sl }, ...trio("a").slice(1)]), /player 1 needs a skill level from 1 to 9/);
  }
  await refuses(() => register(db, id, "Rail Birds", phone, [{ name: "Ann", sl: 3 }, { name: " ann", sl: 3 }, { name: "Ben", sl: 3 }]), /ann is listed twice/);
  await refuses(() => register(db, id, "Rail Birds", phone, trio("a", [6, 6, 7])), /combined skill level is 19\. The cap is 16/);
  assert.equal((await requests(db, id)).requests.length, 0, "nothing above left a request behind");

  // Names and skill levels are stored trimmed, the levels as whole numbers.
  await register(db, id, "  Rail Birds ", " 416-555-0101 ", [{ name: " Ann ", sl: 3.0 }, { name: "Ben", sl: 4 }, { name: "Cat", sl: 9 }]);
  const [r] = (await requests(db, id)).requests;
  assert.deepEqual([r.teamName, r.phone, r.players], ["Rail Birds", "416-555-0101", [{ name: "Ann", sl: 3 }, { name: "Ben", sl: 4 }, { name: "Cat", sl: 9 }]]);
  await db.close();
});

test("the same captain's phone, however it is typed, is registered once", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu06";
  await teamEvent(db, id);

  await register(db, id, "Rail Birds", "(416) 555-0101");
  assert.deepEqual(await register(db, id, "Other Name", "+1 416 555 0101", trio("Other")), { status: "listed" });
  assert.deepEqual(await register(db, id, "Rail Birds", "416.555.0101"), { status: "listed" });
  // Added, the phone has still asked: the answer stays the same and no second row is made.
  const [first] = (await requests(db, id)).requests;
  await setStatus(db, id, first.id, "added");
  assert.deepEqual(await register(db, id, "Rail Birds B", "4165550101", trio("B")), { status: "listed" });
  assert.equal((await requests(db, id)).requests.length, 1);

  // A different event is a different list.
  await teamEvent(db, "teamsu07");
  assert.deepEqual(await register(db, "teamsu07", "Rail Birds", "416-555-0101"), { status: "requested" });
  await db.close();
});

test("a team name already on the board or already asked for is refused", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu08";
  const e = await teamEvent(db, id);
  await save(db, addTeam(e, { name: "Dead Stroke", players: trio("Dead") }), 1);

  await refuses(() => register(db, id, "dead stroke ", "416-555-0101"), /another team already has that name/);
  await register(db, id, "Rail Birds", "416-555-0102");
  await refuses(() => register(db, id, "RAIL BIRDS", "416-555-0103", trio("x")), /another team already has that name/);
  // Once a request is declined its name is free again.
  const [rail] = (await requests(db, id)).requests;
  await setStatus(db, id, rail.id, "declined");
  assert.deepEqual(await register(db, id, "Rail Birds", "416-555-0103", trio("x")), { status: "requested" });
  await db.close();
});

test("spots left follow the teams whose deposit is in, and a full field asks for the waiting list", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu09";
  let e = await teamEvent(db, id, { maxTeams: 2 });
  e = addTeam(e, { name: "One", players: trio("One") }, 100);
  e = addTeam(e, { name: "Two", players: trio("Two") });
  await save(db, e, 1);
  // A team with no deposit yet does not hold a spot.
  assert.equal((await info(db, id))?.spotsLeft, 1);
  assert.deepEqual(await register(db, id, "Three", "416-555-0103"), { status: "requested" });

  await save(db, recordPayment(e, e.teams[1].id, 100), 2);
  assert.equal((await info(db, id))?.spotsLeft, 0);
  assert.deepEqual(await register(db, id, "Four", "416-555-0104"), { status: "waitlisted" });
  // The director's list works the waiting list out now: with no spot left, both wait.
  assert.deepEqual(
    (await requests(db, id)).requests.map((r) => [r.teamName, r.waitlist]),
    [
      ["Three", true],
      ["Four", true],
    ],
  );
  await db.close();
});

/** Puts `count` requests straight into the table, as junk from many phones would. */
async function flood(db: PGlite, id: string, count: number, status = "new") {
  await db.exec("reset role");
  await db.query(
    `insert into public.team_requests (event_id, team_name, captain_name, captain_phone, phone_key, players, status)
     select $1, 'Team ' || n || ' ' || $2, 'Captain', '416' || lpad(n::text, 7, '0'), '416' || lpad(n::text, 7, '0'), '[]'::jsonb, $2
       from generate_series((select count(*) from public.team_requests where event_id = $1) + 1, (select count(*) from public.team_requests where event_id = $1) + $3) n`,
    [id, status, count],
  );
  await db.exec("set role anon");
}

test("an event takes at most 200 open team requests, and declined ones make room", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu10";
  await teamEvent(db, id, { maxTeams: 24 });
  await flood(db, id, 200);
  await refuses(() => register(db, id, "One Too Many", "905-555-0101"), /reached its sign-up limit/);

  // The director declines the junk; a real team can ask again.
  const junk = (await requests(db, id)).requests;
  for (const r of junk.slice(0, 5)) await setStatus(db, id, r.id, "declined");
  assert.deepEqual(await register(db, id, "Real Team", "905-555-0101"), { status: "requested" });

  // However many are declined, an event holds at most 1000 rows.
  await flood(db, id, 799, "declined");
  assert.equal((await requests(db, id)).requests.length, 1000);
  await refuses(() => register(db, id, "Late Team", "905-555-0102"), /reached its sign-up limit/);
  // A declined captain asking again reuses their own row, so the limit does not stop them.
  const declinedPhone = junk[0].phone;
  assert.deepEqual(await register(db, id, "Back Again", declinedPhone, trio("Back")), { status: "requested" });
  await db.close();
});

test("a declined request can be restored to its place, and its captain can ask again", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu16";
  await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101", trio("Rail"), "cap@example.com", "Marcus T.");
  await register(db, id, "Hill Hill", "416-555-0102", trio("Hill"));
  const [rail] = (await requests(db, id)).requests;

  await setStatus(db, id, rail.id, "declined");
  assert.deepEqual((await info(db, id))?.requested, ["Hill Hill"]);
  // Restoring puts it back where it was in line, ahead of the later team.
  await setStatus(db, id, rail.id, "new");
  assert.deepEqual((await info(db, id))?.requested, ["Rail Birds", "Hill Hill"]);
  assert.deepEqual(
    (await requests(db, id)).requests.map((r) => [r.teamName, r.status]),
    [
      ["Rail Birds", "new"],
      ["Hill Hill", "new"],
    ],
  );

  // Declined, the captain asks again with a fixed roster: same row, new details, back of the line.
  await setStatus(db, id, rail.id, "declined");
  const fixed = [{ name: "Marcus T.", sl: 3 }, { name: "Priya S.", sl: 5 }, { name: "Dev K.", sl: 6 }];
  assert.deepEqual(await register(db, id, "Rail  Birds", "+1 (416) 555-0101", fixed, null, "Marcus T."), { status: "requested" });
  const list = (await requests(db, id)).requests;
  assert.equal(list.length, 2);
  assert.deepEqual(
    list.map((r) => [r.teamName, r.status, r.phone, r.email]),
    [
      ["Hill Hill", "new", "416-555-0102", null],
      ["Rail Birds", "new", "+1 (416) 555-0101", null],
    ],
  );
  assert.equal(list[1].id, rail.id);
  assert.deepEqual(list[1].players, fixed);
  // Now open again, the phone is listed.
  assert.deepEqual(await register(db, id, "Rail Birds", "416-555-0101"), { status: "listed" });
  await db.close();
});

test("a restore is refused when its name or players have been taken since", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu17";
  const e = await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101", trio("Rail"));
  const [rail] = (await requests(db, id)).requests;
  await setStatus(db, id, rail.id, "declined");

  // Another captain takes the name.
  await register(db, id, "rail birds", "416-555-0102", trio("Other"));
  await refuses(() => setStatus(db, id, rail.id, "new"), /^another team already has that name$/);
  const other = (await requests(db, id)).requests.find((r) => r.id !== rail.id);
  await setStatus(db, id, other?.id ?? "", "declined");

  // The director puts one of its players on a team.
  await save(db, addTeam(e, { name: "Dead Stroke", players: [{ name: "rail  2", sl: 4 }, { name: "Nina P.", sl: 2 }, { name: "Omar H.", sl: 7 }] }), 1);
  await refuses(() => setStatus(db, id, rail.id, "new"), /^Rail 2 is already on Dead Stroke$/);
  assert.equal((await requests(db, id)).requests.find((r) => r.id === rail.id)?.status, "declined");
  await db.close();
});

test("a player already on a team or in another request is refused, so every request can be added", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu18";
  let e = await teamEvent(db, id);
  e = addTeam(e, { name: "Dead Stroke", players: trio("Ann") });
  await save(db, e, 1);

  // On the board.
  await refuses(() => register(db, id, "Rail Birds", "416-555-0101", [{ name: "Zed", sl: 3 }, { name: " ANN   2 ", sl: 5 }, { name: "Yan", sl: 7 }]), /^ANN 2 is already on Dead Stroke$/);
  // In another request waiting for the host.
  await register(db, id, "Cue Crew", "416-555-0102", trio("Cue"));
  await refuses(() => register(db, id, "Rail Birds", "416-555-0101", [{ name: "Zed", sl: 3 }, { name: "cue 3", sl: 5 }, { name: "Yan", sl: 7 }]), /^cue 3 is already on Cue Crew$/);
  assert.equal((await requests(db, id)).requests.length, 1, "neither refusal left a request");

  // A declined request holds nobody.
  const [cue] = (await requests(db, id)).requests;
  await setStatus(db, id, cue.id, "declined");
  assert.deepEqual(await register(db, id, "Rail Birds", "416-555-0101", [{ name: "Zed", sl: 3 }, { name: "cue 3", sl: 5 }, { name: "Yan", sl: 7 }]), { status: "requested" });

  // A team the director withdraws frees its players once the event is saved.
  await refuses(() => register(db, id, "Hill Hill", "416-555-0103", [{ name: "Ann 1", sl: 3 }, { name: "Bo", sl: 3 }, { name: "Cy", sl: 3 }]), /Ann 1 is already on Dead Stroke/);
  await save(db, setWithdrawn(e, e.teams[0].id, true), 2);
  assert.deepEqual(await register(db, id, "Hill Hill", "416-555-0103", [{ name: "Ann 1", sl: 3 }, { name: "Bo", sl: 3 }, { name: "Cy", sl: 3 }]), { status: "requested" });
  await db.close();
});

test("an added team's name and players stay taken until the director saves without it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu19";
  let e = await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101", trio("Rail"));
  const [rail] = (await requests(db, id)).requests;

  // Marked added before the director's save reaches the database: still taken.
  await setStatus(db, id, rail.id, "added");
  await refuses(() => register(db, id, "Rail Birds", "416-555-0102", trio("Other")), /another team already has that name/);
  await refuses(() => register(db, id, "Hill Hill", "416-555-0102", [{ name: "rail 1", sl: 3 }, { name: "Bo", sl: 3 }, { name: "Cy", sl: 3 }]), /rail 1 is already on Rail Birds/);

  // The save carries the team, so the board keeps it taken.
  e = addTeam(e, { name: "Rail Birds", players: trio("Rail") });
  await save(db, e, 1);
  await refuses(() => register(db, id, "Rail Birds", "416-555-0102", trio("Other")), /another team already has that name/);

  // Withdrawn and saved: the name and players are free for another team.
  await save(db, setWithdrawn(e, e.teams[0].id, true), 2);
  assert.deepEqual(await register(db, id, "Rail Birds", "416-555-0102", trio("Rail")), { status: "requested" });
  await db.close();
});

test("a request moves only new to added or declined, and declined back to new", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu20";
  await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101");
  await register(db, id, "Hill Hill", "416-555-0102");
  const [rail, hill] = (await requests(db, id)).requests;

  await setStatus(db, id, rail.id, "added");
  // A second tap, or a second device, changes nothing and is not an error.
  await setStatus(db, id, rail.id, "added");
  await refuses(() => setStatus(db, id, rail.id, "new"), /already on your team list/);
  await refuses(() => setStatus(db, id, rail.id, "declined"), /withdraw it in the Teams tab/);

  await setStatus(db, id, hill.id, "declined");
  await setStatus(db, id, hill.id, "declined");
  await refuses(() => setStatus(db, id, hill.id, "added"), /restore this request before adding/);
  await refuses(() => setStatus(db, id, hill.id, null as unknown as string), /bad status/);
  assert.deepEqual(
    (await requests(db, id)).requests.map((r) => r.status),
    ["added", "declined"],
  );
  await db.close();
});

test("team names are stored cleaned, compared without case or extra spaces, and hidden characters are refused", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu21";
  await teamEvent(db, id);
  const tab = String.fromCharCode(9);
  await register(db, id, `  Rail ${tab}  Birds `, "416-555-0101", [{ name: " Ann   Lee ", sl: 3 }, { name: "Ben", sl: 4 }, { name: "Cat", sl: 5 }], null, " Marcus   T. ");
  const [r] = (await requests(db, id)).requests;
  assert.deepEqual([r.teamName, r.captainName, r.players[0].name], ["Rail Birds", "Marcus T.", "Ann Lee"]);
  assert.deepEqual((await info(db, id))?.requested, ["Rail Birds"]);
  await refuses(() => register(db, id, "RAIL   BIRDS", "416-555-0102", trio("x")), /another team already has that name/);
  await refuses(() => register(db, id, "Hill", "416-555-0102", [{ name: "ann lee", sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }]), /ann lee is already on Rail Birds/);

  const hidden = (code: number) => `Rail${String.fromCharCode(code)}Birds`;
  for (const code of [0x202e, 0x2066, 0x200f, 0x0007, 0x200b, 0xfeff, 0x0085]) {
    await refuses(() => register(db, id, hidden(code), "416-555-0103", trio("y")), /team name has a character that can't be shown/);
  }
  await refuses(() => register(db, id, "Hill", "416-555-0103", trio("y"), null, hidden(0x202e)), /captain's name has a character/);
  await refuses(() => register(db, id, "Hill", "416-555-0103", [{ name: hidden(0x2067), sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }]), /player 1's name has a character/);
  // Accents and emoji are ordinary.
  assert.deepEqual(await register(db, id, "Les Bérets 🎱", "416-555-0104", trio("z")), { status: "requested" });
  await db.close();
});

test("the director's waiting list follows the deposits, oldest request first", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu22";
  let e = await teamEvent(db, id, { maxTeams: 3 });
  e = addTeam(e, { name: "One", players: trio("One") }, 100);
  await save(db, e, 1);
  for (const [n, team] of ["Two", "Three", "Four"].entries()) await register(db, id, team, `416-555-010${n}`);
  const waiting = async () => (await requests(db, id)).requests.map((r) => [r.teamName, r.waitlist]);
  // Two spots left: the first two new requests fit, the third waits.
  assert.deepEqual(await waiting(), [
    ["Two", false],
    ["Three", false],
    ["Four", true],
  ]);
  // Another deposit comes in: one spot left.
  e = addTeam(e, { name: "Five", players: trio("Five") }, 100);
  await save(db, e, 2);
  assert.deepEqual(await waiting(), [
    ["Two", false],
    ["Three", true],
    ["Four", true],
  ]);
  // Declining the first request moves the others up.
  const [two] = (await requests(db, id)).requests;
  await setStatus(db, id, two.id, "declined");
  assert.deepEqual(await waiting(), [
    ["Two", false],
    ["Three", false],
    ["Four", true],
  ]);
  await db.close();
});

test("a broken public copy is refused in plain words, never with a database error", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu11";
  await db.query("select public.save_tournament($1, $2, $3, null, 0)", [id, KEY, JSON.stringify({ id, kind: "team", teamSize: "three", slCap: 1e40, maxTeams: "x", teams: "none" })]);
  await db.query("select public.set_team_signup($1, $2, true)", [id, KEY]);
  assert.equal((await info(db, id))?.spotsLeft, 0);
  await refuses(() => register(db, id, "Rail Birds", "416-555-0101"), /does not take team sign-ups/);
  await db.close();
});

test("the public sees team names only, and the director's functions need the key", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu12";
  await teamEvent(db, id);
  await register(db, id, "Rail Birds", "(416) 555-0199", trio("Rail Birds"), "private-captain@example.com", "Secret Captain");

  const shown = JSON.stringify(await info(db, id));
  assert.ok(shown.includes("Rail Birds"));
  for (const secret of ["555", "0199", "private-captain", "Secret Captain"]) {
    assert.ok(!shown.includes(secret), `the public summary leaks ${secret}`);
  }
  const summary = (await db.query<{ s: unknown }>("select public.set_team_signup($1, $2, true) as s", [id, KEY])).rows[0].s;
  assert.ok(!JSON.stringify(summary).includes("0199"));
  // The request is not written into the event: its public copy and revision are as the director saved them.
  const row = (await db.query<{ state: unknown; rev: number }>("select state, rev from public.tournaments where id = $1", [id])).rows[0];
  assert.equal(row.rev, 1);
  assert.ok(!JSON.stringify(row.state).includes("Rail Birds"));

  const [r] = (await requests(db, id)).requests;
  await refuses(() => requests(db, id, OTHER_KEY), /wrong key/);
  await refuses(() => db.query("select public.set_team_signup($1, $2, false)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.set_team_signup($1, null, false)", [id]), /wrong key/);
  await refuses(() => setStatus(db, id, r.id, "declined", OTHER_KEY), /wrong key/);
  await refuses(() => setStatus(db, id, r.id, "banned"), /bad status/);

  // A request only answers to its own event's key.
  await teamEvent(db, "teamsu13");
  await refuses(() => setStatus(db, "teamsu13", r.id, "declined"), /no such request/);
  assert.equal((await requests(db, id)).requests[0].status, "new");

  // The tables and helpers cannot be reached at all.
  await refuses(() => db.query("select * from public.team_requests"), /permission denied/);
  await refuses(() => db.query("select * from public.team_signup_settings"), /permission denied/);
  await refuses(() => db.query("update public.team_requests set status = 'added'"), /permission denied/);
  await refuses(() => db.query("insert into public.team_signup_settings (event_id, open) values ($1, true)", ["teamsu13"]), /permission denied/);
  await refuses(() => db.query("select public.team_spots_left('{}'::jsonb)"), /permission denied/);
  await refuses(() => db.query("select public.team_event_number('{}'::jsonb, 'x', 1, 2)"), /permission denied/);
  await db.close();
});

test("running the scripts again keeps every request and setting", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu14";
  await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101", trio("Rail Birds"), "cap@example.com");

  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");

  assert.deepEqual(await info(db, id), { open: true, name: "Triple Threat", date: "2026-12-19", spotsLeft: 4, requested: ["Rail Birds"] });
  assert.deepEqual(await register(db, id, "Rail Birds", "4165550101"), { status: "listed" });
  await refuses(() => db.query("select * from public.team_requests"), /permission denied/);
  await db.close();
});

// PGlite has one connection and runs these one after another, so this does not
// race: it checks that the same phone sent twice in a row makes one row. On
// Supabase the settings row lock in register_team and unique (event_id,
// phone_key) are what keep two at once to one row.
test("the same team sent twice in a row is one request", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu15";
  await teamEvent(db, id);
  const replies = await Promise.all([register(db, id, "Rail Birds", "416-555-0101"), register(db, id, "Rail Birds", "416-555-0101")]);
  assert.deepEqual(replies.map((r) => r.status).sort(), ["listed", "requested"]);
  assert.equal((await requests(db, id)).requests.length, 1);
  await db.close();
});

test("a cancelled event takes no new team requests and no restores; declining still works, and reopening lets teams ask again (0010)", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsucx";
  const e = await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101");
  await register(db, id, "Hill Hill", "416-555-0102");
  const [rail, hill] = (await requests(db, id)).requests;
  await setStatus(db, id, hill.id, "declined");

  const cancelled = cancelEvent(e, "Venue lost power");
  assert.equal((await save(db, cancelled, 1)).status, "saved");
  await refuses(() => register(db, id, "Cue Crew", "416-555-0103"), /^this event was cancelled$/);
  // Every phone hears the same, whether it asked before or not.
  await refuses(() => register(db, id, "Rail Birds", "416-555-0101"), /^this event was cancelled$/);
  await refuses(() => setStatus(db, id, hill.id, "new"), /^this event was cancelled$/);
  await setStatus(db, id, rail.id, "declined");
  assert.deepEqual(
    (await requests(db, id)).requests.map((r) => [r.teamName, r.status]),
    [
      ["Rail Birds", "declined"],
      ["Hill Hill", "declined"],
    ],
  );

  assert.equal((await save(db, reopenEvent(cancelled), 2)).status, "saved");
  await setStatus(db, id, hill.id, "new");
  assert.deepEqual(await register(db, id, "Cue Crew", "416-555-0103"), { status: "requested" });
  await db.close();
});

test("deleting a team event takes its team requests, phones and all (0010's delete_event)", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsudl";
  await teamEvent(db, id);
  await register(db, id, "Rail Birds", "416-555-0101", trio("Rail Birds"), "cap@example.com");
  const left = async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{ n: number }>(
      "select (select count(*) from public.team_requests where event_id = $1) + (select count(*) from public.team_signup_settings where event_id = $1) as n",
      [id],
    );
    await db.exec("set role anon");
    return Number(rows[0].n);
  };
  assert.equal(await left(), 2);
  assert.deepEqual((await db.query<{ r: unknown }>("select public.delete_event($1, $2) as r", [id, KEY])).rows[0].r, { status: "deleted" });
  assert.equal(await left(), 0);
  await refuses(() => register(db, id, "Cue Crew", "416-555-0103"), /sign-ups are not open for this event/);
  await db.close();
});
