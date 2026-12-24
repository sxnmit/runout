// L4 (docs/specs/leagues.md): starting a season writes the round robin; it can
// be made again until a result is in; nights and single matches move.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
type Fixture = { id: string; week: number; playDate: string; status: string; home: { name: string }; away: { name: string } | null; divisionId: string };
type Data = {
  league: { id: string };
  operatorKey: string;
  season: { id: string; status: string; startsOn: string };
  division: { id: string };
  team: { id: string };
  joinCode: string;
  fixtures: Fixture[];
  moved: number;
};
type Sent = { status: number; body: { data: Data; error?: ApiError } };

async function setup(teamsPerDivision: number[], players = 2) {
  const pg = await freshDatabase();
  const deps: LeagueDeps = { store: pgliteStore(pg), league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => NOW };
  let ip = 0;
  const call = async (method: string, path: string, body?: unknown, key?: string): Promise<Sent> => {
    const headers: Record<string, string> = { "x-forwarded-for": `198.51.100.${++ip % 250}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  const made = await call("POST", "/api/v1/leagues", { name: "Tuesday" });
  const key = made.body.data.operatorKey;
  const L = `/api/v1/leagues/${made.body.data.league.id}`;
  const S = `${L}/seasons/${(await call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-10", weekday: 2, rosterMin: 2, skipDates: ["2027-01-26"] }, key)).body.data.season.id}`;
  await call("POST", `${S}/status`, { status: "open" }, key);
  let n = 0;
  const teams: { id: string; joinCode: string }[] = [];
  for (const [d, count] of teamsPerDivision.entries()) {
    const div = (await call("POST", `${S}/divisions`, { name: `D${d}` }, key)).body.data.division.id;
    for (let i = 0; i < count; i++) {
      const t = (await call("POST", `${S}/teams`, { name: `T${d}-${i}`, divisionId: div, captain: { name: `C${++n}`, phone: `416555${String(n).padStart(4, "0")}` } })).body.data;
      for (let p = 1; p < players; p++) await call("POST", "/api/v1/leagues/join", { code: t.joinCode, name: `P${++n}`, phone: `416555${String(n).padStart(4, "0")}` });
      teams.push({ id: t.team.id, joinCode: t.joinCode });
    }
  }
  return { pg, call, key, S, teams };
}

test("a season won't start with a thin division or short rosters", async () => {
  const one = await setup([1]);
  assert.match((await one.call("POST", `${one.S}/start`, undefined, one.key)).body.error?.message ?? "", /D0 needs at least 2 teams/);
  await one.pg.close();
  const short = await setup([2], 1);
  assert.match((await short.call("POST", `${short.S}/start`, undefined, short.key)).body.error?.message ?? "", /fewer than 2 players/);
  await short.pg.close();
});

test("starting writes every division's round robin on the league night, skipping holidays, and locks teams", async () => {
  const { pg, call, key, S, teams } = await setup([4, 3]);
  const started = await call("POST", `${S}/start`, undefined, key);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.data.season.status, "running");
  const f = started.body.data.fixtures;
  assert.equal(f.filter((x) => x.away !== null).length, 6 + 3);
  assert.equal(f.filter((x) => x.away === null).length, 3, "3 teams: one bye a week");
  assert.deepEqual([...new Set(f.map((x) => x.playDate))], ["2027-01-12", "2027-01-19", "2027-02-02"]);
  // Teams are locked now.
  const late = await call("POST", `${S}/teams`, { name: "Late", divisionId: f[0].divisionId, captain: { name: "Lou", phone: "4165559999" } });
  assert.equal(late.status, 422);
  // But players can still join a team.
  assert.equal((await call("POST", "/api/v1/leagues/join", { code: teams[0].joinCode, name: "Sub", phone: "4165558888" })).status, 201);
  // The public can read the schedule.
  const read = await call("GET", `${S}/schedule`);
  assert.equal(read.body.data.fixtures.length, f.length);
  assert.ok(!/phone|hash|code/i.test(JSON.stringify(read.body.data.fixtures)));
  await pg.close();
});

test("the schedule can be made again with new dates until a result is in", async () => {
  const { pg, call, key, S } = await setup([4]);
  await call("POST", `${S}/start`, undefined, key);
  const again = await call("POST", `${S}/schedule`, { startsOn: "2027-01-14", weekday: 4, skipDates: [] }, key);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual([...new Set(again.body.data.fixtures.map((x) => x.playDate))], ["2027-01-14", "2027-01-21", "2027-01-28"]);
  await pg.query("insert into league.results (fixture_id, home_games, away_games, entered_by) values ($1, 5, 4, 'home')", [again.body.data.fixtures[0].id]);
  assert.match((await call("POST", `${S}/schedule`, {}, key)).body.error?.message ?? "", /Results are in/);
  await pg.close();
});

test("a night is postponed, then moved; one match is moved or cancelled; played matches can't be", async () => {
  const { pg, call, key, S } = await setup([4]);
  const f = (await call("POST", `${S}/start`, undefined, key)).body.data.fixtures;
  const off = await call("POST", `${S}/nights`, { date: "2027-01-19" }, key);
  assert.equal(off.body.data.moved, 2);
  assert.deepEqual(off.body.data.fixtures.filter((x) => x.playDate === "2027-01-19").map((x) => x.status), ["postponed", "postponed"]);
  const moved = await call("POST", `${S}/nights`, { date: "2027-01-19", to: "2027-02-09" }, key);
  assert.deepEqual(moved.body.data.fixtures.filter((x) => x.playDate === "2027-02-09").map((x) => x.status), ["scheduled", "scheduled"]);
  assert.match((await call("POST", `${S}/nights`, { date: "2027-03-30" }, key)).body.error?.message ?? "", /no match left/);
  const one = f.find((x) => x.week === 1) as Fixture;
  assert.equal((await call("PATCH", `${S}/fixtures/${one.id}`, { status: "cancelled" }, key)).status, 200);
  await pg.query("update league.fixtures set status = 'played' where id = $1", [one.id]);
  assert.match((await call("PATCH", `${S}/fixtures/${one.id}`, { playDate: "2027-03-02" }, key)).body.error?.message ?? "", /has a result/);
  assert.equal((await call("PATCH", `${S}/fixtures/${one.id}`, { playDate: "2027-02-30" }, key)).status, 400);
  await pg.close();
});
