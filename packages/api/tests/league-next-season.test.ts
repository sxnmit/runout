// Start next season (docs/decisions/0048-next-season.md) through /api/v1/leagues, on PGlite as
// runout_server: last season's teams, captains and players on record come into a new season
// with the same settings; never a result, fixture, standing, join code or leave code. The
// operator key only. Captains run their team in the new season with the code or device key they
// already hold. Nobody else gets or learns anything.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { isDeviceKey } from "@runout/domain/access";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import { hashKey } from "../src/server/save-event.ts";
import { newDeviceKey } from "../src/server/device-keys.ts";
import { SKIP_MAX } from "../src/server/league/carry.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data: any; error?: ApiError } };
const phone = (n: number) => `416555${String(n).padStart(4, "0")}`;
const ANN = "00000000-0000-4000-8000-0000000000a1";

async function setup() {
  const pg = await freshDatabase();
  const store = pgliteStore(pg);
  const deps: LeagueDeps = { store, league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => NOW };
  let ip = 0;
  const call = async (method: string, path: string, body?: unknown, key?: string): Promise<Sent> => {
    const headers: Record<string, string> = { "x-forwarded-for": `198.51.100.${++ip % 250}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  const made = await call("POST", "/api/v1/leagues", { name: "Tuesday" });
  const key = made.body.data.operatorKey as string;
  const leagueId = made.body.data.league.id as string;
  const L = `/api/v1/leagues/${leagueId}`;
  const season = await call("POST", `${L}/seasons`, { name: "Winter", gameType: "9-ball", startsOn: "2027-01-12", weekday: 2, gamesPerMatch: 7, pointsWin: 3, rosterMin: 2, rosterMax: 4, playoffTeams: 2, skipDates: ["2027-02-16"] }, key);
  const seasonId = season.body.data.season.id as string;
  const S = `${L}/seasons/${seasonId}`;
  const divA = (await call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id as string;
  const divB = (await call("POST", `${S}/divisions`, { name: "B", sort: 1 }, key)).body.data.division.id as string;
  await call("POST", `${S}/status`, { status: "open" }, key);
  const teams: Record<string, { id: string; captainCode: string; joinCode: string; leaveCode: string }> = {};
  let n = 0;
  for (const [name, div] of [["Sharks", divA], ["Rails", divA], ["Bankers", divB], ["Cues", divB]] as const) {
    const t = await call("POST", `${S}/teams`, { name, divisionId: div, captain: { name: `${name} Captain`, phone: phone(++n), email: `${name.toLowerCase()}@example.com` } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    teams[name] = { id: t.body.data.team.id, captainCode: t.body.data.captainCode, joinCode: t.body.data.joinCode, leaveCode: t.body.data.leaveCode };
    const j = await call("POST", "/api/v1/leagues/join", { code: t.body.data.joinCode, name: `${name} Player`, phone: phone(++n), email: `p${n}@example.com` });
    assert.equal(j.status, 201, JSON.stringify(j.body));
  }
  const started = await call("POST", `${S}/start`, undefined, key);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  return { pg, store, call, key, leagueId, L, S, seasonId, divA, divB, teams };
}

type Setup = Awaited<ReturnType<typeof setup>>;
const pickerOf = async (s: Setup) => (await s.call("GET", `${s.S}/next`, undefined, s.key)).body.data;
const startNext = (s: Setup, body: Record<string, unknown> = {}, key = s.key) => s.call("POST", `${s.S}/next`, { name: "Spring", startsOn: "2027-04-06", ...body }, key);
const count = async (s: Setup, sql: string) => Number((await s.pg.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0].n);

test("the picker lists last season's teams and players with roles, and nothing private", async () => {
  const s = await setup();
  const r = await s.call("GET", `${s.S}/next`, undefined, s.key);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.equal(d.from.name, "Winter");
  assert.deepEqual(d.divisions.map((x: { name: string }) => x.name), ["A", "B"]);
  assert.deepEqual(d.teams.map((t: { name: string }) => t.name), ["Bankers", "Cues", "Rails", "Sharks"]);
  const sharks = d.teams.find((t: { name: string }) => t.name === "Sharks");
  assert.deepEqual(sharks.players.map((p: { name: string; role: string; onRecord: boolean }) => [p.name, p.role, p.onRecord]), [["Sharks Captain", "captain", true], ["Sharks Player", "player", true]]);
  assert.deepEqual(d.settings.skipDates, [], "nights off don't carry");
  assert.equal(d.settings.gamesPerMatch, 7);
  const text = JSON.stringify(r.body);
  assert.doesNotMatch(text, /416555|@example\.com/, "no phone or email in the picker");
  const hashes = (await s.pg.query<{ h: string }>("select captain_code_hash as h from league.teams union all select join_code_hash from league.teams union all select leave_code_hash from league.roster where leave_code_hash is not null")).rows.map((x) => x.h);
  for (const h of hashes) assert.ok(!text.includes(h), "no code hash in the picker");
  for (const t of Object.values(s.teams)) for (const c of [t.captainCode, t.joinCode, t.leaveCode]) assert.ok(!text.includes(c), "no code in the picker");
  await s.pg.close();
});

test("all by default: the next season has the same settings, divisions, teams, captains and players, and no results", async () => {
  const s = await setup();
  // A result in last season, so a copy of any would show.
  const fx = (await s.pg.query<{ id: string }>("select id from league.fixtures where season_id = $1 and away_team_id is not null limit 1", [s.seasonId])).rows[0].id;
  await s.pg.query("insert into league.results (fixture_id, home_games, away_games, entered_by) values ($1, 4, 2, 'operator')", [fx]);
  const playersBefore = await count(s, "public.players");
  const lastBefore = (await s.pg.query("select * from league.roster where season_id = $1 order by id", [s.seasonId])).rows;

  const r = await startNext(s, { weekday: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const season = r.body.data.season;
  assert.equal(season.status, "draft");
  assert.equal(season.name, "Spring");
  assert.equal(season.startsOn, "2027-04-06");
  assert.equal(season.weekday, 3);
  for (const k of ["gameType", "format", "rounds", "gamesPerMatch", "pointsWin", "pointsTie", "pointsLoss", "rosterMin", "rosterMax", "playoffTeams"]) {
    assert.equal(season[k], (await s.call("GET", s.L)).body.data.league.seasons[0][k], `${k} is last season's`);
  }
  assert.deepEqual(season.skipDates, []);
  assert.equal(r.body.data.teams.length, 4);
  assert.ok(r.body.data.teams.every((t: { players: number }) => t.players === 2));

  const next = season.id as string;
  // Divisions by name, teams in the same-named division.
  const placed = (await s.pg.query<{ team: string; division: string }>("select t.name as team, d.name as division from league.teams t join league.divisions d on d.id = t.division_id where t.season_id = $1 order by t.name", [next])).rows;
  assert.deepEqual(placed.map((x) => [x.team, x.division]), [["Bankers", "B"], ["Cues", "B"], ["Rails", "A"], ["Sharks", "A"]]);
  // Same player records, names and roles; no leave codes; nobody new on record.
  const rows = (await s.pg.query<{ player_id: string; display_name: string; role: string; leave_code_hash: string | null }>("select player_id, display_name, role, leave_code_hash from league.roster where season_id = $1 order by display_name", [next])).rows;
  assert.equal(rows.length, 8);
  assert.ok(rows.every((x) => x.leave_code_hash === null && x.player_id !== null));
  const old = (await s.pg.query<{ player_id: string; display_name: string; role: string }>("select player_id, display_name, role from league.roster where season_id = $1 order by display_name", [s.seasonId])).rows;
  assert.deepEqual(rows.map((x) => [x.player_id, x.display_name, x.role]), old.map((x) => [x.player_id, x.display_name, x.role]));
  assert.equal(await count(s, "public.players"), playersBefore, "no player record made or copied");
  // Never a fixture, result or standing in the new season; last season untouched.
  assert.equal(await count(s, `league.fixtures where season_id = '${next}'`), 0);
  assert.equal(await count(s, `league.results r join league.fixtures f on f.id = r.fixture_id where f.season_id = '${next}'`), 0);
  assert.deepEqual((await s.pg.query("select * from league.roster where season_id = $1 order by id", [s.seasonId])).rows, lastBefore, "last season's rosters unchanged");
  assert.equal(await count(s, `league.results r join league.fixtures f on f.id = r.fixture_id where f.season_id = '${s.seasonId}'`), 1);
  // Join codes are new and never answered; captain codes are the same team's.
  const codes = (await s.pg.query<{ name: string; season_id: string; c: string; j: string }>("select name, season_id, captain_code_hash as c, join_code_hash as j from league.teams order by name, created_at")).rows;
  for (const name of ["Sharks", "Rails", "Bankers", "Cues"]) {
    const [a, b] = codes.filter((x) => x.name === name);
    assert.equal(a.c, b.c, `${name} keeps its captain code`);
    assert.notEqual(a.j, b.j, `${name} gets a new join code`);
  }
  const text = JSON.stringify(r.body);
  assert.doesNotMatch(text, /416555|@example\.com|Code"/, "the answer carries no phone, email or code");
  for (const x of codes) assert.ok(!text.includes(x.c) && !text.includes(x.j));
  // Last season's join link doesn't open the new team.
  const j = await s.call("POST", "/api/v1/leagues/join", { code: s.teams.Sharks.joinCode, name: "Late", phone: phone(90) });
  assert.notEqual(j.body.data?.team?.seasonId, next);
  await s.pg.close();
});

test("teams and players can be left out; a team must keep a captain; a stale list is refused and nothing is written", async () => {
  const s = await setup();
  const picker = await pickerOf(s);
  const byName = (n: string) => picker.teams.find((t: { name: string }) => t.name === n);
  const sharks = byName("Sharks");
  const seasons = await count(s, "league.seasons");

  const noCaptain = await startNext(s, { skipPlayers: [sharks.players[0].id] });
  assert.equal(noCaptain.status, 422);
  assert.match(noCaptain.body.error?.message ?? "", /Sharks needs one of its captains/);
  assert.equal(noCaptain.body.error?.fields[0].path, `team:${sharks.id}`);
  const stale = await startNext(s, { skipTeams: ["00000000-0000-4000-8000-000000000099"] });
  assert.equal(stale.status, 422);
  assert.match(stale.body.error?.message ?? "", /isn't one of last season's/);
  const stalePlayer = await startNext(s, { skipPlayers: ["00000000-0000-4000-8000-000000000099"] });
  assert.equal(stalePlayer.status, 422);
  assert.equal(await count(s, "league.seasons"), seasons, "nothing written on a refusal");

  const r = await startNext(s, { skipTeams: [byName("Cues").id], skipPlayers: [sharks.players[1].id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const made = r.body.data.teams.map((t: { name: string; players: number }) => [t.name, t.players]).sort();
  assert.deepEqual(made, [["Bankers", 2], ["Rails", 2], ["Sharks", 1]]);
  // Leaving the whole team out (captains with it) is fine.
  const again = await startNext(s, { name: "Summer", skipTeams: picker.teams.map((t: { id: string }) => t.id) });
  assert.equal(again.status, 201);
  assert.deepEqual(again.body.data.teams, []);
  assert.equal(await count(s, `league.divisions where season_id = '${again.body.data.season.id}'`), 2, "divisions come even with no teams");
  // Too many ids in one request is refused before anything is read.
  const many = Array.from({ length: SKIP_MAX + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  assert.equal((await startNext(s, { skipPlayers: many })).status, 400);
  await s.pg.close();
});

test("players whose record is gone and withdrawn teams don't come back; phones come only from records still there", async () => {
  const s = await setup();
  // Rails' player's record is deleted (their row stays, named, with no record).
  const railsPlayer = (await s.pg.query<{ player_id: string }>("select r.player_id from league.roster r join league.teams t on t.id = r.team_id where t.name = 'Rails' and r.role = 'player'")).rows[0].player_id;
  await s.pg.query("delete from public.players where id = $1", [railsPlayer]);
  // Cues withdraw mid-season.
  assert.equal((await s.call("DELETE", `${s.S}/teams/${s.teams.Cues.id}`, undefined, s.teams.Cues.captainCode)).status, 200);
  const picker = await pickerOf(s);
  const rails = picker.teams.find((t: { name: string }) => t.name === "Rails");
  assert.deepEqual(rails.players.map((p: { onRecord: boolean }) => p.onRecord), [true, false]);
  assert.equal(picker.teams.find((t: { name: string }) => t.name === "Cues").withdrawn, true);
  // Leaving out the player with no record, or the withdrawn team, is the same as not: they're never sent.
  const r = await startNext(s);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.teams.map((t: { name: string; players: number }) => [t.name, t.players]).sort(), [["Bankers", 2], ["Rails", 1], ["Sharks", 2]]);
  const next = r.body.data.season.id as string;
  assert.equal(await count(s, `league.roster where season_id = '${next}' and player_id is null`), 0);
  // The operator sees the captain's phone in the new season: it is read from the same record.
  const newRails = r.body.data.teams.find((t: { name: string }) => t.name === "Rails").id;
  const op = await s.call("GET", `${s.L}/seasons/${next}/teams/${newRails}`, undefined, s.key);
  assert.deepEqual(op.body.data.team.roster.map((x: { name: string; phone: string }) => [x.name, x.phone]), [["Rails Captain", phone(3)]]);
  await s.pg.close();
});

test("each captain runs the new team with the code they hold or their device key; nobody else can", async () => {
  const s = await setup();
  await s.pg.exec(`insert into auth.users (id) values ('${ANN}'); insert into public.accounts (user_id, display_name) values ('${ANN}', 'Ann');`);
  // Ann linked Sharks to her account and has a device key for it (decision 0041).
  assert.equal(await s.store.access!.claim(ANN, "team", s.teams.Sharks.id, hashKey(s.teams.Sharks.captainCode as never)), "claimed");
  const device = newDeviceKey();
  assert.equal((await s.store.access!.recover(ANN, null, "phone", [hashKey(device)])).status, "ok");
  assert.ok(isDeviceKey(device));

  const r = await startNext(s);
  const next = r.body.data.season.id as string;
  const id = (name: string) => r.body.data.teams.find((t: { name: string }) => t.name === name).id as string;
  const T = (name: string) => `${s.L}/seasons/${next}/teams/${id(name)}`;

  const byCode = await s.call("GET", T("Sharks"), undefined, s.teams.Sharks.captainCode);
  assert.equal(byCode.body.data?.as, "captain", JSON.stringify(byCode.body));
  const byDevice = await s.call("GET", T("Sharks"), undefined, device);
  assert.equal(byDevice.body.data?.as, "captain", JSON.stringify(byDevice.body));
  // A captain can act in the new season: a new join link for the new team.
  const link = await s.call("POST", `${T("Sharks")}/join-code`, undefined, device);
  assert.equal(link.status, 200);
  const joined = await s.call("POST", "/api/v1/leagues/join", { code: link.body.data.joinCode, name: "New", phone: phone(80) });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  assert.equal(joined.body.data.team.id, id("Sharks"), "the new join link opens the new team");
  // Another team's captain, a player's leave code, and no key get nothing.
  assert.equal((await s.call("GET", T("Sharks"), undefined, s.teams.Rails.captainCode)).status, 403);
  assert.equal((await s.call("GET", T("Sharks"), undefined, s.teams.Sharks.leaveCode)).status, 403);
  assert.equal((await s.call("GET", T("Sharks"))).status, 401);

  // Last season's team points the captain at the new one; the public league read shows no code.
  const old = await s.call("GET", `${s.S}/teams/${s.teams.Sharks.id}`, undefined, s.teams.Sharks.captainCode);
  assert.deepEqual(old.body.data.later, [{ seasonId: next, seasonName: "Spring", seasonStatus: "draft", teamId: id("Sharks"), teamName: "Sharks" }]);
  assert.deepEqual(byCode.body.data.later, [], "the new team points nowhere");
  const pub = JSON.stringify((await s.call("GET", s.L)).body);
  for (const t of Object.values(s.teams)) assert.ok(!pub.includes(t.captainCode) && !pub.includes(hashKey(t.captainCode as never)));
  assert.doesNotMatch(pub, /416555|@example\.com/);
  await s.pg.close();
});

test("only the operator, only from a season that has started, only while the league isn't archived", async () => {
  const s = await setup();
  for (const [method, body] of [["GET", undefined], ["POST", { name: "Spring", startsOn: "2027-04-06" }]] as const) {
    assert.equal((await s.call(method, `${s.S}/next`, body)).status, 401, `${method} with no key`);
    assert.equal((await s.call(method, `${s.S}/next`, body, s.teams.Sharks.captainCode)).status, 403, `${method} with a captain code`);
  }
  assert.equal(await count(s, "league.seasons"), 1);
  // Another league's key gets nothing either.
  const other = await s.call("POST", "/api/v1/leagues", { name: "Other" });
  assert.equal((await startNext(s, {}, other.body.data.operatorKey)).status, 403);
  // A draft season can't be the start of a next one.
  const draft = (await s.call("POST", `${s.L}/seasons`, { name: "Later", startsOn: "2027-09-07", weekday: 2 }, s.key)).body.data.season.id;
  const fromDraft = await s.call("GET", `${s.L}/seasons/${draft}/next`, undefined, s.key);
  assert.equal(fromDraft.status, 422);
  assert.match(fromDraft.body.error?.message ?? "", /starts from one that has started/);
  // Done works; archived doesn't.
  await s.pg.query("update league.seasons set status = 'done' where id = $1", [s.seasonId]);
  assert.equal((await s.call("GET", `${s.S}/next`, undefined, s.key)).status, 200);
  await s.call("PATCH", s.L, { archived: true }, s.key);
  const archived = await startNext(s);
  assert.equal(archived.status, 422);
  assert.match(archived.body.error?.message ?? "", /archived/);
  // Settings the season rule refuses are refused (a bad date), and a name is needed.
  await s.call("PATCH", s.L, { archived: false }, s.key);
  assert.equal((await startNext(s, { startsOn: "2027-13-40" })).status, 400);
  assert.equal((await startNext(s, { name: "  " })).status, 400);
  assert.equal((await startNext(s, { weekday: 9 })).status, 400);
  await s.pg.close();
});

// Reviewer, PR 402: a captain the operator leaves out, or who left during the season, must not run
// the new team with last season's captain code. The team gets a new one, answered once.
async function rawCodeStored(s: Setup, code: string): Promise<string[]> {
  const tables = (await s.pg.query<{ t: string }>("select format('%I.%I', table_schema, table_name) as t from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')")).rows;
  const hits: string[] = [];
  for (const { t } of tables) {
    const n = (await s.pg.query<{ n: number }>(`select count(*)::int as n from ${t} x where x::text like $1`, [`%${code}%`])).rows[0].n;
    if (n > 0) hits.push(t);
  }
  return hits;
}

test("the maker left out: the new team gets a new captain code, the old code is refused there, last season is untouched", async () => {
  const s = await setup();
  const picker = await pickerOf(s);
  const sharks = picker.teams.find((t: { name: string }) => t.name === "Sharks");
  const [ann, bob] = sharks.players as { id: string; name: string; madeTeam: boolean }[];
  assert.deepEqual([ann.name, ann.madeTeam, bob.name, bob.madeTeam], ["Sharks Captain", true, "Sharks Player", false]);
  // Bob becomes co-captain by a role change (he gets no code), then the operator leaves Ann out.
  assert.equal((await s.call("PATCH", `${s.S}/teams/${s.teams.Sharks.id}/players/${bob.id}`, { role: "captain" }, s.key)).status, 200);
  const oldBefore = (await s.pg.query("select * from league.teams where id = $1", [s.teams.Sharks.id])).rows;
  const rosterBefore = (await s.pg.query("select * from league.roster where team_id = $1 order by id", [s.teams.Sharks.id])).rows;

  const r = await startNext(s, { skipPlayers: [ann.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const next = r.body.data.season.id as string;
  const made = r.body.data.teams as { id: string; name: string; captainCode?: string }[];
  const fresh = made.find((t) => t.name === "Sharks") as { id: string; captainCode: string };
  assert.equal(typeof fresh.captainCode, "string");
  assert.notEqual(fresh.captainCode, s.teams.Sharks.captainCode);
  assert.deepEqual(made.filter((t) => t.captainCode).map((t) => t.name), ["Sharks"], "teams whose captains all came back get no code");
  const T = `${s.L}/seasons/${next}/teams/${fresh.id}`;

  // Ann's old code: refused on every captain step of the new team.
  const old = s.teams.Sharks.captainCode;
  assert.equal((await s.call("GET", T, undefined, old)).status, 403);
  assert.equal((await s.call("PATCH", T, { name: "Taken over" }, old)).status, 403);
  assert.equal((await s.call("POST", `${T}/join-code`, undefined, old)).status, 403);
  assert.equal((await s.call("DELETE", T, undefined, old)).status, 403);
  assert.equal(await count(s, `league.teams where id = '${fresh.id}' and name = 'Sharks'`), 1, "the new team is still there, still named Sharks");

  // The new code runs the new team.
  const byNew = await s.call("GET", T, undefined, fresh.captainCode);
  assert.equal(byNew.body.data?.as, "captain", JSON.stringify(byNew.body));
  assert.deepEqual(byNew.body.data.team.roster.map((x: { name: string; role: string }) => [x.name, x.role]), [["Sharks Player", "captain"]]);
  assert.equal((await s.call("POST", `${T}/join-code`, undefined, fresh.captainCode)).status, 200);

  // Last season's team is untouched, still opens with the old code, and doesn't point at the new team.
  assert.deepEqual((await s.pg.query("select * from league.teams where id = $1", [s.teams.Sharks.id])).rows, oldBefore);
  assert.deepEqual((await s.pg.query("select * from league.roster where team_id = $1 order by id", [s.teams.Sharks.id])).rows, rosterBefore);
  const oldRead = await s.call("GET", `${s.S}/teams/${s.teams.Sharks.id}`, undefined, old);
  assert.equal(oldRead.body.data?.as, "captain");
  assert.deepEqual(oldRead.body.data.later, [], "the old code learns nothing about the new team");
  assert.equal((await s.call("GET", `${s.S}/teams/${s.teams.Sharks.id}`, undefined, fresh.captainCode)).status, 403, "the new code doesn't open last season's team");

  // Only the hash is kept: the raw code is in no table, and the stored hash is its hash.
  assert.equal(await count(s, `league.teams where id = '${fresh.id}' and captain_code_hash = '${hashKey(fresh.captainCode as never)}'`), 1);
  assert.deepEqual(await rawCodeStored(s, fresh.captainCode), []);
  // Other teams keep their codes.
  const rails = made.find((t) => t.name === "Rails") as { id: string };
  assert.equal((await s.call("GET", `${s.L}/seasons/${next}/teams/${rails.id}`, undefined, s.teams.Rails.captainCode)).body.data?.as, "captain");
  await s.pg.close();
});

test("a maker who left during the season, or stepped down to player and is left out, doesn't keep the new team", async () => {
  const s = await setup();
  const picker = await pickerOf(s);
  const players = (name: string) => picker.teams.find((t: { name: string }) => t.name === name).players as { id: string }[];
  // Sharks: Ann hands the captain role to Bob and leaves mid-season with her leave code.
  const [ann, bob] = players("Sharks");
  assert.equal((await s.call("PATCH", `${s.S}/teams/${s.teams.Sharks.id}/players/${bob.id}`, { role: "captain" }, s.key)).status, 200);
  assert.equal((await s.call("DELETE", `${s.S}/teams/${s.teams.Sharks.id}/players/${ann.id}`, undefined, s.teams.Sharks.leaveCode)).status, 200);
  // Rails: the maker steps down to player (still holding the code) and is left out.
  const [railsMaker, railsPlayer] = players("Rails");
  assert.equal((await s.call("PATCH", `${s.S}/teams/${s.teams.Rails.id}/players/${railsPlayer.id}`, { role: "captain" }, s.key)).status, 200);
  assert.equal((await s.call("PATCH", `${s.S}/teams/${s.teams.Rails.id}/players/${railsMaker.id}`, { role: "player" }, s.key)).status, 200);
  const again = await pickerOf(s);
  const sharks = again.teams.find((t: { name: string }) => t.name === "Sharks");
  assert.equal(sharks.makerLeft, true);
  assert.deepEqual(sharks.players.map((p: { name: string }) => p.name), ["Sharks Player"]);
  assert.equal(again.teams.find((t: { name: string }) => t.name === "Bankers").makerLeft, false);

  const r = await startNext(s, { skipPlayers: [railsMaker.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const next = r.body.data.season.id as string;
  const made = r.body.data.teams as { id: string; name: string; captainCode?: string }[];
  assert.deepEqual(made.filter((t) => t.captainCode).map((t) => t.name).sort(), ["Rails", "Sharks"]);
  for (const name of ["Sharks", "Rails"] as const) {
    const t = made.find((x) => x.name === name) as { id: string; captainCode: string };
    const T = `${s.L}/seasons/${next}/teams/${t.id}`;
    assert.equal((await s.call("GET", T, undefined, s.teams[name].captainCode)).status, 403, `${name}: old code refused`);
    assert.equal((await s.call("GET", T, undefined, t.captainCode)).body.data?.as, "captain", `${name}: new code works`);
  }
  await s.pg.close();
});

test("two taps make one next season: a second with the same name is refused and writes nothing", async () => {
  const s = await setup();
  const [a, b] = await Promise.all([startNext(s), startNext(s, { name: " spring " })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 422]);
  const refused = a.status === 422 ? a : b;
  assert.match(refused.body.error?.message ?? "", /already has a season called/);
  assert.equal(await count(s, "league.seasons"), 2);
  assert.equal(await count(s, "league.teams"), 8);
  await s.pg.close();
});
