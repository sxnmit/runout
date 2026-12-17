// L3 (docs/specs/leagues.md): teams and rosters through /api/v1/leagues, on
// PGlite as runout_server. Codes are shown once; one team per player per
// season; the last captain can't leave; withdrawing after the start keeps the
// team and forfeits its unplayed matches.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
type Roster = { id: string; name: string; role: string; phone?: string }[];
type Data = {
  league: { id: string };
  operatorKey: string;
  season: { id: string };
  division: { id: string };
  team: { id: string; name: string; divisionId: string; withdrawn: boolean; roster: Roster };
  captainCode: string;
  joinCode: string;
  leaveCode: string;
  rosterId: string;
  as: string;
  removed: boolean;
};
type Sent = { status: number; body: { data: Data; error?: ApiError } };

async function setup() {
  const pg = await freshDatabase();
  const deps: LeagueDeps = { store: pgliteStore(pg), league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => NOW };
  let ip = 0;
  // A new address per call, so the create limits never get in the way here.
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
  const season = await call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 2, rosterMax: 3 }, key);
  const S = `${L}/seasons/${season.body.data.season.id}`;
  const div = (await call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id;
  const div2 = (await call("POST", `${S}/divisions`, { name: "B" }, key)).body.data.division.id;
  return { pg, call, key, L, S, div, div2 };
}

const phone = (n: number) => `416555${String(n).padStart(4, "0")}`;

async function team(call: Awaited<ReturnType<typeof setup>>["call"], S: string, div: string, name: string, n: number) {
  const t = await call("POST", `${S}/teams`, { name, divisionId: div, captain: { name: `Captain ${n}`, phone: phone(n) } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  return t.body.data;
}

test("teams can't be made until the season is open; a captain then makes one and gets its codes once", async () => {
  const { pg, call, key, S, div } = await setup();
  const early = await call("POST", `${S}/teams`, { name: "Sharks", divisionId: div, captain: { name: "Ann", phone: phone(1) } });
  assert.equal(early.status, 422);
  await call("POST", `${S}/status`, { status: "open" }, key);
  const t = await team(call, S, div, "Sharks", 1);
  assert.deepEqual(t.team.roster.map((r) => [r.name, r.role]), [["Captain 1", "captain"]]);
  assert.equal(t.team.roster[0].phone, undefined, "a captain doesn't see phones");
  const { rows } = await pg.query<{ c: string; j: string }>("select captain_code_hash as c, join_code_hash as j from league.teams");
  assert.ok(rows[0].c !== t.captainCode && rows[0].j !== t.joinCode);
  // The captain reads the team with the captain code; the operator with the key sees phones.
  assert.equal((await call("GET", `${S}/teams/${t.team.id}`, undefined, t.captainCode)).body.data.as, "captain");
  const op = await call("GET", `${S}/teams/${t.team.id}`, undefined, key);
  assert.equal(op.body.data.as, "operator");
  assert.equal(op.body.data.team.roster[0].phone, phone(1));
  // Same name in the season, or a captain already on a team, is refused.
  assert.match((await call("POST", `${S}/teams`, { name: "Sharks", divisionId: div, captain: { name: "Bob", phone: phone(2) } })).body.error?.message ?? "", /already has a team/);
  assert.match((await call("POST", `${S}/teams`, { name: "Rails", divisionId: div, captain: { name: "Ann", phone: phone(1) } })).body.error?.message ?? "", /already on a team/);
  await pg.close();
});

test("players join with the join code up to the roster limit, once per season; a new join code retires the old one", async () => {
  const { pg, call, key, S, div } = await setup();
  await call("POST", `${S}/status`, { status: "open" }, key);
  const t = await team(call, S, div, "Sharks", 1);
  const join = (code: string, n: number) => call("POST", "/api/v1/leagues/join", { code, name: `Player ${n}`, phone: phone(n) });
  const p2 = await join(t.joinCode, 2);
  assert.equal(p2.status, 201, JSON.stringify(p2.body));
  assert.match(p2.body.data.leaveCode, /^[0-9a-f-]{36}$/);
  assert.match((await join(t.joinCode, 2)).body.error?.message ?? "", /already on a team/);
  assert.equal((await join(t.joinCode, 3)).status, 201);
  assert.match((await join(t.joinCode, 4)).body.error?.message ?? "", /full \(3 players\)/);
  assert.equal((await join("not-a-real-code", 5)).status, 404);
  const fresh = await call("POST", `${S}/teams/${t.team.id}/join-code`, undefined, t.captainCode);
  assert.equal(fresh.status, 200);
  assert.equal((await join(t.joinCode, 5)).status, 404, "the old link stops working");
  await pg.close();
});

test("captains: hand over, add a co-captain, the last captain can't step down or leave", async () => {
  const { pg, call, key, S, div } = await setup();
  await call("POST", `${S}/status`, { status: "open" }, key);
  const t = await team(call, S, div, "Sharks", 1);
  const T = `${S}/teams/${t.team.id}`;
  const p2 = (await call("POST", "/api/v1/leagues/join", { code: t.joinCode, name: "Bea", phone: phone(2) })).body.data;
  const captainRow = t.team.roster[0].id;
  assert.match((await call("PATCH", `${T}/players/${captainRow}`, { role: "player" }, t.captainCode)).body.error?.message ?? "", /needs a captain/);
  assert.match((await call("DELETE", `${T}/players/${captainRow}`, undefined, t.leaveCode)).body.error?.message ?? "", /Hand the captain role/);
  assert.equal((await call("PATCH", `${T}/players/${p2.rosterId}`, { role: "captain" }, t.captainCode)).status, 200);
  const handed = await call("PATCH", `${T}/players/${captainRow}`, { role: "player" }, t.captainCode);
  assert.deepEqual(handed.body.data.team.roster.map((r) => [r.name, r.role]), [["Bea", "captain"], ["Captain 1", "player"]]);
  // A player's leave code removes only that player.
  assert.equal((await call("DELETE", `${T}/players/${p2.rosterId}`, undefined, t.leaveCode)).status, 403);
  assert.equal((await call("DELETE", `${T}/players/${captainRow}`, undefined, t.leaveCode)).status, 200);
  await pg.close();
});

test("before the start a leaving player and a withdrawn team are removed; after, they stay marked and unplayed matches are forfeits", async () => {
  const { pg, call, key, S, div, div2 } = await setup();
  await call("POST", `${S}/status`, { status: "open" }, key);
  const a = await team(call, S, div, "Sharks", 1);
  const b = await team(call, S, div, "Rails", 2);
  const gone = await team(call, S, div, "Gone", 3);
  // Captains can move their team to another division before the start.
  assert.equal((await call("PATCH", `${S}/teams/${a.team.id}`, { divisionId: div2 }, a.captainCode)).body.data.team.divisionId, div2);
  await call("PATCH", `${S}/teams/${a.team.id}`, { divisionId: div }, a.captainCode);
  const withdrawn = await call("DELETE", `${S}/teams/${gone.team.id}`, undefined, gone.captainCode);
  assert.equal(withdrawn.body.data.removed, true);
  const p = (await call("POST", "/api/v1/leagues/join", { code: a.joinCode, name: "Pat", phone: phone(7) })).body.data;
  const q = (await call("POST", "/api/v1/leagues/join", { code: a.joinCode, name: "Quin", phone: phone(8) })).body.data;
  assert.equal((await call("DELETE", `${S}/teams/${a.team.id}/players/${p.rosterId}`, undefined, p.leaveCode)).status, 200);
  assert.equal((await pg.query("select 1 from league.roster where id = $1", [p.rosterId])).rows.length, 0, "removed before the start");
  // The season starts (L4 makes the schedule; here a fixture is written by hand).
  const seasonId = S.split("/").pop();
  await pg.query("update league.seasons set status = 'running' where id = $1", [seasonId]);
  await pg.query("insert into league.fixtures (season_id, division_id, week, play_date, home_team_id, away_team_id) values ($1, $2, 1, '2027-01-12', $3, $4)", [seasonId, div, a.team.id, b.team.id]);
  assert.match((await call("PATCH", `${S}/teams/${a.team.id}`, { divisionId: div2 }, a.captainCode)).body.error?.message ?? "", /locked once the season has started/);
  assert.equal((await call("DELETE", `${S}/teams/${a.team.id}/players/${q.rosterId}`, undefined, a.captainCode)).status, 200);
  assert.equal((await pg.query<{ left: boolean }>("select left_at is not null as left from league.roster where id = $1", [q.rosterId])).rows[0].left, true);
  const out = await call("DELETE", `${S}/teams/${b.team.id}`, undefined, key);
  assert.equal(out.body.data.removed, false);
  assert.equal((await pg.query<{ status: string }>("select status from league.fixtures")).rows[0].status, "forfeit");
  await pg.close();
});

test("a wrong code is 403 and counted; another team's captain code doesn't open this team", async () => {
  const { pg, call, key, S, div } = await setup();
  await call("POST", `${S}/status`, { status: "open" }, key);
  const a = await team(call, S, div, "Sharks", 1);
  const b = await team(call, S, div, "Rails", 2);
  assert.equal((await call("GET", `${S}/teams/${a.team.id}`, undefined, b.captainCode)).status, 403);
  assert.equal((await call("PATCH", `${S}/teams/${a.team.id}`, { name: "Mine" }, b.captainCode)).status, 403);
  assert.equal((await call("GET", `${S}/teams/${a.team.id}`)).status, 401);
  const { rows } = await pg.query<{ n: number }>("select count(*)::int as n from public.api_limits where bucket like 'wrong-key:team:%'");
  assert.ok(rows[0].n >= 1);
  await pg.close();
});
