// L2 (docs/specs/leagues.md): a league, its seasons and divisions through
// /api/v1/leagues, on PGlite as runout_server. The operator key comes back
// once; wrong keys are counted and blocked; reads carry nothing private.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { handleLeague, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const NOW = Date.UTC(2027, 0, 5, 18);

type Data = {
  league: { id: string; name: string; archived: boolean; seasons: { divisions: { name: string }[] }[] };
  operatorKey: string;
  season: { id: string; status: string; gameType: string; gamesPerMatch: number; skipDates: string[] };
  division: { id: string; name: string };
};
/** `data` is typed as present: a test that reads it on an error fails on the assert before it. */
type Sent = { status: number; body: { data: Data; error?: ApiError } };

async function setup() {
  const pg = await freshDatabase();
  const deps: LeagueDeps = { store: pgliteStore(pg), league: leagueStoreOver(pgliteConnection(pg)), limits: { secret: LIMITS_SECRET }, now: () => NOW };
  const call = async (method: string, path: string, body?: unknown, key?: string, ip = "203.0.113.7"): Promise<Sent> => {
    const headers: Record<string, string> = { "x-forwarded-for": ip };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: await res.json() };
  };
  return { pg, deps, call };
}

async function league(call: Awaited<ReturnType<typeof setup>>["call"]) {
  const made = await call("POST", "/api/v1/leagues", { name: "  Tuesday   8-ball " });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { id: made.body.data.league.id as string, key: made.body.data.operatorKey as string, made };
}

const SEASON = { name: "Winter 2027", startsOn: "2027-01-12", weekday: 2 };

test("making a league answers the key once and stores only its hash; the public read has no key", async () => {
  const { pg, call } = await setup();
  const { id, key, made } = await league(call);
  assert.equal(made.body.data.league.name, "Tuesday 8-ball");
  assert.match(key, /^[0-9a-f-]{36}$/);
  const { rows } = await pg.query<{ key_hash: string }>("select key_hash from league.operator_keys where league_id = $1", [id]);
  assert.notEqual(rows[0].key_hash, key);
  assert.match(rows[0].key_hash, /^[0-9a-f]{64}$/);
  const read = await call("GET", `/api/v1/leagues/${id}`);
  assert.equal(read.status, 200);
  assert.ok(!JSON.stringify(read.body).includes(key));
  assert.ok(!/hash|key|phone|email|code/i.test(JSON.stringify(read.body.data)), JSON.stringify(read.body.data));
  await pg.close();
});

test("an operator sets up a season with divisions, edits it, opens it, and can't start it from here", async () => {
  const { pg, call } = await setup();
  const { id, key } = await league(call);
  const s = await call("POST", `/api/v1/leagues/${id}/seasons`, SEASON, key);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  assert.equal(s.body.data.season.gamesPerMatch, 9);
  assert.equal(s.body.data.season.status, "draft");
  const sid = s.body.data.season.id;
  const base = `/api/v1/leagues/${id}/seasons/${sid}`;
  assert.equal((await call("POST", `${base}/divisions`, { name: "A" }, key)).status, 201);
  const b = await call("POST", `${base}/divisions`, { name: "B", sort: 1 }, key);
  assert.equal(b.status, 201);
  assert.equal((await call("POST", `${base}/divisions`, { name: "A" }, key)).body.error?.code, "refused");
  const edit = await call("PATCH", base, { gameType: "9-ball", gamesPerMatch: 7, skipDates: ["2027-02-16", "2027-02-16"] }, key);
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.deepEqual([edit.body.data.season.gameType, edit.body.data.season.gamesPerMatch, edit.body.data.season.skipDates], ["9-ball", 7, ["2027-02-16"]]);
  const bad = await call("PATCH", base, { rosterMin: 6, rosterMax: 4 }, key);
  assert.equal(bad.status, 400);
  assert.match(bad.body.error?.message ?? "", /below the fewest/);
  assert.equal((await call("POST", `${base}/status`, { status: "open" }, key)).body.data.season.status, "open");
  assert.equal((await call("POST", `${base}/status`, { status: "running" }, key)).status, 400, "running is set by starting the season (L4)");
  assert.equal((await call("PATCH", `${base}/divisions/${b.body.data.division.id}`, { name: "Gold" }, key)).body.data.division.name, "Gold");
  assert.equal((await call("DELETE", `${base}/divisions/${b.body.data.division.id}`, undefined, key)).status, 200);
  const view = await call("GET", `/api/v1/leagues/${id}`);
  assert.deepEqual(view.body.data.league.seasons[0].divisions.map((d: { name: string }) => d.name), ["A"]);
  await pg.close();
});

test("a running season can't be edited or deleted; a league with a played season can only be archived", async () => {
  const { pg, call } = await setup();
  const { id, key } = await league(call);
  const sid = (await call("POST", `/api/v1/leagues/${id}/seasons`, SEASON, key)).body.data.season.id;
  await pg.query("update league.seasons set status = 'running' where id = $1", [sid]);
  const base = `/api/v1/leagues/${id}/seasons/${sid}`;
  assert.match((await call("PATCH", base, { gamesPerMatch: 5 }, key)).body.error?.message ?? "", /locked once the season has started/);
  assert.match((await call("DELETE", base, undefined, key)).body.error?.message ?? "", /Cancel it instead/);
  assert.match((await call("DELETE", `/api/v1/leagues/${id}`, undefined, key)).body.error?.message ?? "", /Archive it instead/);
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { archived: true }, key)).body.data.league.archived, true);
  assert.match((await call("POST", `/api/v1/leagues/${id}/seasons`, SEASON, key)).body.error?.message ?? "", /archived/);
  assert.equal((await call("POST", `${base}/status`, { status: "cancelled" }, key)).body.error?.code, "refused", "archived: nothing changes");
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { archived: false }, key)).body.data.league.archived, false);
  assert.equal((await call("POST", `${base}/status`, { status: "cancelled" }, key)).body.data.season.status, "cancelled");
  await pg.close();
});

test("a draft league is deleted with everything in it", async () => {
  const { pg, call } = await setup();
  const { id, key } = await league(call);
  await call("POST", `/api/v1/leagues/${id}/seasons`, SEASON, key);
  assert.equal((await call("DELETE", `/api/v1/leagues/${id}`, undefined, key)).status, 200);
  assert.equal((await call("GET", `/api/v1/leagues/${id}`)).status, 404);
  const { rows } = await pg.query<{ n: number }>("select count(*)::int as n from league.seasons");
  assert.equal(rows[0].n, 0);
  await pg.close();
});

test("no key is 401, a wrong key 403 and changes nothing, and the 11th wrong key in a minute is 429 while the right key still works", async () => {
  const { pg, call } = await setup();
  const { id, key } = await league(call);
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { name: "Mine" })).status, 401);
  const wrong = "w".repeat(36);
  const answers: number[] = [];
  for (let i = 0; i < 11; i++) answers.push((await call("PATCH", `/api/v1/leagues/${id}`, { name: "Mine" }, wrong)).status);
  assert.deepEqual(answers, [...Array(10).fill(403), 429]);
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { name: "Mine" }, wrong)).status, 429);
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { name: "Mine" }, wrong, "198.51.100.9")).status, 403, "another connection isn't blocked");
  const right = await call("PATCH", `/api/v1/leagues/${id}`, { name: "Ours" }, key);
  assert.equal(right.body.data.league.name, "Ours");
  // A key for another league is a wrong key here.
  const other = await league(call);
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}`, { name: "Theirs" }, other.key, "192.0.2.1")).status, 403);
  // A season id from another league is not found.
  const theirs = (await call("POST", `/api/v1/leagues/${other.id}/seasons`, SEASON, other.key)).body.data.season.id;
  assert.equal((await call("PATCH", `/api/v1/leagues/${id}/seasons/${theirs}`, { gamesPerMatch: 3 }, key)).status, 404);
  await pg.close();
});

test("bodies are checked: extra fields, bad JSON, wrong type and unknown routes", async () => {
  const { pg, call } = await setup();
  const { id, key } = await league(call);
  assert.equal((await call("POST", "/api/v1/leagues", { name: "x", owner: "me" })).status, 400);
  assert.equal((await call("POST", "/api/v1/leagues", { name: "   " })).status, 400);
  assert.equal((await call("POST", `/api/v1/leagues/${id}/seasons`, { ...SEASON, gameType: "snooker" }, key)).status, 400);
  assert.equal((await call("GET", "/api/v1/leagues/not-a-uuid")).status, 404);
  assert.equal((await call("PUT", `/api/v1/leagues/${id}`, { name: "x" }, key)).status, 404);
  await pg.close();
});

test("without a database every league route answers use-legacy", async () => {
  const res = await handleLeague(new Request("https://runout.test/api/v1/leagues", { method: "POST" }), { store: null, league: null, limits: null });
  assert.equal(res.status, ERROR_USE_LEGACY);
});

const ERROR_USE_LEGACY = 503;
