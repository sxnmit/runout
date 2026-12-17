// L3 races on a real Postgres 16 (docs/specs/leagues.md): many players joining
// one team at once never pass the roster limit, and one player joining two
// teams at once ends up on one. Needs RUNOUT_PG_BIN (a Postgres 16 bin folder).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresConnection, postgresStore } from "@runout/db/server";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";
const LIMITS_SECRET = "test-only limits secret, 32 chars or more";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike("alter role runout_server login;"));
});
after(() => cluster?.stop());

type Sent = { status: number; body: { data?: Record<string, never>; error?: { code: string; message: string } } };

function arena(callers: number) {
  const { dir, port } = cluster as Cluster;
  const database = `league_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const target = { host: dir, port, user: "runout_server", database };
  const deps: LeagueDeps[] = Array.from({ length: callers }, () => ({
    store: postgresStore(target),
    league: leagueStoreOver(postgresConnection(target)),
    limits: { secret: LIMITS_SECRET },
  }));
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 2, onnotice: () => {} });
  const call = async (caller: number, method: string, path: string, body?: unknown, key?: string): Promise<Sent> => {
    const headers: Record<string, string> = { "x-forwarded-for": `198.51.100.${caller + 1}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await handleLeague(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps[caller]);
    return { status: res.status, body: (await res.json()) as Sent["body"] };
  };
  return { call, admin };
}

const phone = (n: number) => `416555${String(n).padStart(4, "0")}`;
const data = <T>(s: Sent) => s.body.data as unknown as T;

async function openSeason(call: ReturnType<typeof arena>["call"], rosterMax: number) {
  const made = data<{ league: { id: string }; operatorKey: string }>(await call(0, "POST", "/api/v1/leagues", { name: "Race League" }));
  const L = `/api/v1/leagues/${made.league.id}`;
  const season = data<{ season: { id: string } }>(await call(0, "POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 1, rosterMax }, made.operatorKey));
  const S = `${L}/seasons/${season.season.id}`;
  const div = data<{ division: { id: string } }>(await call(0, "POST", `${S}/divisions`, { name: "A" }, made.operatorKey)).division.id;
  await call(0, "POST", `${S}/status`, { status: "open" }, made.operatorKey);
  const team = async (name: string, n: number) =>
    data<{ team: { id: string }; joinCode: string }>(await call(0, "POST", `${S}/teams`, { name, divisionId: div, captain: { name: `Captain ${n}`, phone: phone(n) } }));
  return { team };
}

test("twelve players joining a team with room for seven: exactly seven get on", { skip }, async () => {
  const { call, admin } = arena(12);
  const { team } = await openSeason(call, 8);
  const t = await team("Sharks", 1);
  const answers = await Promise.all(
    Array.from({ length: 12 }, (_, i) => call(i, "POST", "/api/v1/leagues/join", { code: t.joinCode, name: `Player ${i}`, phone: phone(100 + i) })),
  );
  assert.equal(answers.filter((a) => a.status === 201).length, 7, JSON.stringify(answers.map((a) => a.status)));
  assert.ok(answers.filter((a) => a.status !== 201).every((a) => /full/.test(a.body.error?.message ?? "")));
  const [{ n }] = await admin<{ n: number }[]>`select count(*)::int as n from league.roster where team_id = ${t.team.id} and left_at is null`;
  assert.equal(n, 8);
  await admin.end();
});

test("one player joining two teams at the same moment ends up on exactly one", { skip }, async () => {
  const { call, admin } = arena(8);
  const { team } = await openSeason(call, 8);
  const a = await team("Sharks", 1);
  const b = await team("Rails", 2);
  for (let round = 0; round < 4; round++) {
    const who = { name: `Twin ${round}`, phone: phone(500 + round) };
    const answers = await Promise.all([
      call(2 * round, "POST", "/api/v1/leagues/join", { code: a.joinCode, ...who }),
      call(2 * round + 1, "POST", "/api/v1/leagues/join", { code: b.joinCode, ...who }),
    ]);
    const ok = answers.filter((x) => x.status === 201).length;
    // The loser is refused by the rule (422) or by the database's one-team index (answered 500 would be a bug).
    assert.equal(ok, 1, JSON.stringify(answers.map((x) => [x.status, x.body.error?.message])));
    assert.ok(answers.every((x) => x.status === 201 || x.status === 422), JSON.stringify(answers.map((x) => [x.status, x.body.error?.code])));
  }
  await admin.end();
});

test("both captains entering a result at the same moment: one is stored, the other is told to confirm or dispute it", { skip }, async () => {
  const { call, admin } = arena(4);
  const made = data<{ league: { id: string }; operatorKey: string }>(await call(0, "POST", "/api/v1/leagues", { name: "Race League" }));
  const key = made.operatorKey;
  const L = `/api/v1/leagues/${made.league.id}`;
  const S = `${L}/seasons/${data<{ season: { id: string } }>(await call(0, "POST", `${L}/seasons`, { name: "W", startsOn: "2027-01-12", weekday: 2, rosterMin: 1, gamesPerMatch: 3 }, key)).season.id}`;
  const div = data<{ division: { id: string } }>(await call(0, "POST", `${S}/divisions`, { name: "A" }, key)).division.id;
  await call(0, "POST", `${S}/status`, { status: "open" }, key);
  const codes = new Map<string, string>();
  for (const n of [1, 2]) {
    const t = data<{ team: { id: string }; captainCode: string }>(await call(0, "POST", `${S}/teams`, { name: `T${n}`, divisionId: div, captain: { name: `C${n}`, phone: phone(n) } }));
    codes.set(t.team.id, t.captainCode);
  }
  const f = data<{ fixtures: { id: string; home: { id: string }; away: { id: string } | null }[] }>(await call(0, "POST", `${S}/start`, undefined, key)).fixtures[0];
  const answers = await Promise.all([
    call(1, "POST", `${S}/fixtures/${f.id}/result`, { homeGames: 2, awayGames: 1 }, codes.get(f.home.id)),
    call(2, "POST", `${S}/fixtures/${f.id}/result`, { homeGames: 1, awayGames: 2 }, codes.get(f.away?.id as string)),
  ]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [201, 422], JSON.stringify(answers.map((a) => a.body)));
  const [{ n }] = await admin<{ n: number }[]>`select count(*)::int as n from league.result_history where fixture_id = ${f.id}`;
  assert.equal(n, 1);
  await admin.end();
});
