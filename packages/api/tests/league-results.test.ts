// L5 (docs/specs/leagues.md, D-B06): captains enter and confirm or dispute
// results, the operator corrects and records forfeits, history keeps every
// change, and standings count only results that count.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { AUTO_CONFIRM_MS } from "@runout/domain/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

type Fixture = { id: string; week: number; home: { id: string; name: string }; away: { id: string; name: string } | null; result?: { state: string; enteredBy: string } | null };
type Row = { teamId: string; name: string; played: number; won: number; points: number; rank: number };
type Data = {
  league: { id: string };
  operatorKey: string;
  season: { id: string };
  division: { id: string };
  team: { id: string; roster: { id: string }[] };
  captainCode: string;
  joinCode: string;
  fixtures: Fixture[];
  result: { homeGames: number; awayGames: number; state: string; enteredBy: string; rev: number } | null;
  history: { by: string }[];
  divisions: { rows: Row[] }[];
  pending: string[];
};
type Sent = { status: number; body: { data: Data; error?: ApiError } };

async function setup() {
  const pg = await freshDatabase();
  let now = Date.UTC(2027, 0, 12, 23);
  const deps: LeagueDeps = { store: pgliteStore(pg), league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => now };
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
  const S = `${L}/seasons/${(await call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 1, gamesPerMatch: 3 }, key)).body.data.season.id}`;
  await call("POST", `${S}/status`, { status: "open" }, key);
  const div = (await call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id;
  const captains = new Map<string, string>();
  const rosters = new Map<string, string>();
  for (const [i, name] of ["Aces", "Bricks", "Cues", "Diamonds"].entries()) {
    const t = (await call("POST", `${S}/teams`, { name, divisionId: div, captain: { name: `C${i}`, phone: `41655500${i}0` } })).body.data;
    captains.set(t.team.id, t.captainCode);
    rosters.set(t.team.id, t.team.roster[0].id);
  }
  const fx = (await call("POST", `${S}/start`, undefined, key)).body.data.fixtures.filter((f) => f.away !== null);
  return { pg, call, key, S, fx, captains, rosters, later: (ms: number) => (now += ms) };
}

test("a captain enters, the other captain confirms; standings count it; history keeps both steps", async () => {
  const { pg, call, S, fx, captains } = await setup();
  const f = fx[0];
  const home = captains.get(f.home.id) as string;
  const away = captains.get((f.away as { id: string }).id) as string;
  assert.match((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 2 }, home)).body.error?.message ?? "", /add up to 3/);
  const entered = await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1 }, home);
  assert.equal(entered.status, 201, JSON.stringify(entered.body));
  assert.equal(entered.body.data.result?.state, "entered");
  let table = (await call("GET", `${S}/standings`)).body.data;
  assert.deepEqual(table.pending, [f.id]);
  assert.ok(table.divisions[0].rows.every((r) => r.played === 0), "not counted until confirmed");
  assert.match((await call("POST", `${S}/fixtures/${f.id}/result/confirm`, undefined, home)).body.error?.message ?? "", /other captain/);
  const confirmed = await call("POST", `${S}/fixtures/${f.id}/result/confirm`, undefined, away);
  assert.equal(confirmed.body.data.result?.state, "confirmed");
  assert.deepEqual(confirmed.body.data.history.map((h) => h.by), ["home", "away"]);
  table = (await call("GET", `${S}/standings`)).body.data;
  const top = table.divisions[0].rows[0];
  assert.deepEqual([top.teamId, top.won, top.points, top.rank], [f.home.id, 1, 2, 1]);
  // Another team's captain can't touch this match.
  const stranger = [...captains.entries()].find(([id]) => id !== f.home.id && id !== f.away?.id)?.[1] as string;
  assert.equal((await call("POST", `${S}/fixtures/${f.id}/result/dispute`, undefined, stranger)).status, 403);
  await pg.close();
});

test("a dispute holds the result out of the standings until the captain re-enters and it's confirmed, or the operator corrects it", async () => {
  const { pg, call, key, S, fx, captains, later } = await setup();
  const f = fx[0];
  const home = captains.get(f.home.id) as string;
  const away = captains.get((f.away as { id: string }).id) as string;
  await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 3, awayGames: 0 }, home);
  assert.match((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 1, awayGames: 2 }, away)).body.error?.message ?? "", /Confirm it or dispute it/);
  const disputed = await call("POST", `${S}/fixtures/${f.id}/result/dispute`, undefined, away);
  assert.equal(disputed.body.data.result?.state, "disputed");
  later(10 * AUTO_CONFIRM_MS);
  assert.ok((await call("GET", `${S}/standings`)).body.data.divisions[0].rows.every((r) => r.played === 0));
  // Re-entering needs the current revision.
  const rev = disputed.body.data.result?.rev as number;
  assert.equal((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 1, awayGames: 2, rev: rev - 1 }, away)).status, 409);
  assert.equal((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 1, awayGames: 2, rev }, away)).body.data.result?.enteredBy, "away");
  // The public schedule says who entered it now, so the home captain's screen offers Confirm and Dispute again.
  const listed = (await call("GET", `${S}/schedule`)).body.data.fixtures.find((x) => x.id === f.id);
  assert.deepEqual([listed?.result?.state, listed?.result?.enteredBy], ["entered", "away"]);
  // The operator corrects it: confirmed straight away.
  const fixed = await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1 }, key);
  assert.deepEqual([fixed.body.data.result?.state, fixed.body.data.result?.homeGames], ["confirmed", 2]);
  assert.deepEqual(fixed.body.data.history.map((h) => h.by), ["home", "away", "away", "operator"]);
  await pg.close();
});

test("an entered result counts after 48 hours with no dispute", async () => {
  const { pg, call, S, fx, captains, later } = await setup();
  const f = fx[0];
  await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 0, awayGames: 3 }, captains.get(f.home.id));
  later(AUTO_CONFIRM_MS);
  const table = (await call("GET", `${S}/standings`)).body.data;
  assert.deepEqual(table.pending, []);
  assert.equal(table.divisions[0].rows[0].teamId, f.away?.id);
  await pg.close();
});

test("game detail must match the score and list only each team's own players; a forfeit is the operator's", async () => {
  const { pg, call, key, S, fx, captains, rosters } = await setup();
  const f = fx[0];
  const home = captains.get(f.home.id) as string;
  const hp = rosters.get(f.home.id) as string;
  const ap = rosters.get((f.away as { id: string }).id) as string;
  const g = (winner: string, homePlayer = hp, awayPlayer = ap) => ({ winner, homePlayer, awayPlayer });
  assert.match((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1, games: [g("home"), g("away"), g("away")] }, home)).body.error?.message ?? "", /don't match/);
  assert.match((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1, games: [g("home", ap), g("home"), g("away")] }, home)).body.error?.message ?? "", /isn't on that team/);
  assert.equal((await call("POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1, games: [g("home"), g("home"), g("away")] }, home)).status, 201);
  const other = fx[1];
  assert.equal((await call("POST", `${S}/fixtures/${other.id}/forfeit`, { winner: "away" }, captains.get(other.home.id))).status, 403);
  const ff = await call("POST", `${S}/fixtures/${other.id}/forfeit`, { winner: "away" }, key);
  assert.deepEqual([ff.body.data.result?.homeGames, ff.body.data.result?.awayGames, ff.body.data.result?.state], [0, 3, "confirmed"]);
  const { rows } = await pg.query<{ status: string }>("select status from league.fixtures where id = $1", [other.id]);
  assert.equal(rows[0].status, "forfeit");
  await pg.close();
});
