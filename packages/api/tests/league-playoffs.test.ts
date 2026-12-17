// L6 (docs/specs/leagues.md, D-B04): playoffs seed from settled standings,
// winners move on round by round, and the season finishes with a champion.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

type Named = { id: string; name: string } | null;
type Fixture = { id: string; stage: string; home: { id: string; name: string }; away: { id: string; name: string } | null };
type Data = {
  league: { id: string };
  operatorKey: string;
  season: { id: string; status: string };
  division: { id: string };
  team: { id: string };
  fixtures: Fixture[];
  divisions: { name: string; rounds: { week: number; matches: { id: string; home: Named; away: Named; winner: Named; playDate: string }[] }[]; champion: Named }[];
};
type Sent = { status: number; body: { data: Data; error?: ApiError } };

/** A running season of `teams` teams in one division, `playoffTeams` to playoffs, 3 games a match. */
async function setup(teams: number, playoffTeams: number) {
  const pg = await freshDatabase();
  const deps: LeagueDeps = { store: pgliteStore(pg), league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => Date.UTC(2027, 5, 1) };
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
  const S = `${L}/seasons/${(await call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 1, gamesPerMatch: 3, playoffTeams, skipDates: ["2027-02-16"] }, key)).body.data.season.id}`;
  await call("POST", `${S}/status`, { status: "open" }, key);
  const div = (await call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id;
  const strength = new Map<string, number>();
  for (let i = 0; i < teams; i++) {
    const t = (await call("POST", `${S}/teams`, { name: `Team ${i + 1}`, divisionId: div, captain: { name: `C${i}`, phone: `41655501${String(i).padStart(2, "0")}` } })).body.data;
    strength.set(t.team.id, teams - i); // Team 1 strongest.
  }
  const fx = (await call("POST", `${S}/start`, undefined, key)).body.data.fixtures.filter((f) => f.away);
  /** The stronger side wins 2-1 (operator entry, confirmed). */
  const play = async (f: { id: string; home: { id: string } | null; away: { id: string } | null }) => {
    const homeWins = (strength.get(f.home?.id as string) ?? 0) > (strength.get(f.away?.id as string) ?? 0);
    const r = await call("POST", `${S}/fixtures/${f.id}/result`, homeWins ? { homeGames: 2, awayGames: 1 } : { homeGames: 1, awayGames: 2 }, key);
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
  };
  return { pg, call, key, S, fx, play };
}

test("playoffs wait for a settled regular season, seed 1 v 4 and 2 v 3, move winners on and crown a champion", async () => {
  const { pg, call, key, S, fx, play } = await setup(5, 4);
  for (const f of fx.slice(1)) await play(f);
  assert.match((await call("POST", `${S}/playoffs`, undefined, key)).body.error?.message ?? "", /1 regular-season match isn't settled/);
  await play(fx[0]);
  const seeded = await call("POST", `${S}/playoffs`, undefined, key);
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  assert.equal(seeded.body.data.season.status, "playoffs");
  const first = seeded.body.data.divisions[0].rounds[0];
  assert.deepEqual(first.matches.map((m) => [m.home?.name, m.away?.name]), [["Team 1", "Team 4"], ["Team 2", "Team 3"]]);
  assert.equal(first.matches[0].playDate, "2027-02-23", "the night after the last regular night (2027-02-09), past the skipped 2027-02-16");
  assert.match((await call("POST", `${S}/playoffs/next`, undefined, key)).body.error?.message ?? "", /Waiting for results in A/);
  assert.match((await call("POST", `${S}/finish`, undefined, key)).body.error?.message ?? "", /No champion yet in A/);
  for (const m of first.matches) await play({ id: m.id, home: m.home, away: m.away });
  const final = await call("POST", `${S}/playoffs/next`, undefined, key);
  const round2 = final.body.data.divisions[0].rounds[1];
  assert.deepEqual(round2.matches.map((m) => [m.home?.name, m.away?.name]), [["Team 1", "Team 2"]]);
  await play({ id: round2.matches[0].id, home: round2.matches[0].home, away: round2.matches[0].away });
  assert.match((await call("POST", `${S}/playoffs/next`, undefined, key)).body.error?.message ?? "", /Finish the season/);
  const done = await call("POST", `${S}/finish`, undefined, key);
  assert.equal(done.body.data.season.status, "done");
  assert.equal(done.body.data.divisions[0].champion?.name, "Team 1");
  // Public bracket read.
  assert.equal((await call("GET", `${S}/playoffs`)).body.data.divisions[0].champion?.name, "Team 1");
  await pg.close();
});

test("a division too small for the playoff size is refused by name; a season can finish without playoffs", async () => {
  const { pg, call, key, S, fx, play } = await setup(3, 4);
  for (const f of fx) await play(f);
  assert.match((await call("POST", `${S}/playoffs`, undefined, key)).body.error?.message ?? "", /Division A: .*fewer than the 4/);
  const done = await call("POST", `${S}/finish`, undefined, key);
  assert.equal(done.body.data.season.status, "done");
  assert.equal((await call("POST", `${S}/status`, { status: "done" }, key)).status, 400, "done only through finish");
  await pg.close();
});
