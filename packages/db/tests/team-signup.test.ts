// Team sign-up (0009_team_signups.sql) on a real Postgres engine: captains ask
// for a spot from the public page, and only the director sees their phone.

import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { addTeam, createTeamEvent, recordPayment, toPublic, type TeamEvent } from "@runout/domain/teams";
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
  await refuses(() => register(db, id, "x".repeat(61), phone), /team's name/);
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
  // Declined or added, the phone has still asked: the answer stays the same and no second row is made.
  const [first] = (await requests(db, id)).requests;
  await setStatus(db, id, first.id, "declined");
  assert.deepEqual(await register(db, id, "Rail Birds", "4165550101"), { status: "listed" });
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
  assert.deepEqual(
    (await requests(db, id)).requests.map((r) => [r.teamName, r.waitlist]),
    [
      ["Three", false],
      ["Four", true],
    ],
  );
  await db.close();
});

test("an event takes at most 200 team requests", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu10";
  await teamEvent(db, id, { maxTeams: 24 });
  await db.exec("reset role");
  await db.query(
    `insert into public.team_requests (event_id, team_name, captain_name, captain_phone, phone_key, players)
     select $1, 'Team ' || n, 'Captain', '416555' || lpad(n::text, 4, '0'), '416555' || lpad(n::text, 4, '0'), '[]'::jsonb
       from generate_series(1, 200) n`,
    [id],
  );
  await db.exec("set role anon");
  await refuses(() => register(db, id, "One Too Many", "905-555-0101"), /reached its sign-up limit/);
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

// PGlite has one connection and runs these one after another, so this checks
// that one phone never makes two rows. The settings row lock in register_team,
// and the unique (event_id, phone_key), are what make that hold on Supabase.
test("the same team sent twice at once is one request", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "teamsu15";
  await teamEvent(db, id);
  const replies = await Promise.all([register(db, id, "Rail Birds", "416-555-0101"), register(db, id, "Rail Birds", "416-555-0101")]);
  assert.deepEqual(replies.map((r) => r.status).sort(), ["listed", "requested"]);
  assert.equal((await requests(db, id)).requests.length, 1);
  await db.close();
});
