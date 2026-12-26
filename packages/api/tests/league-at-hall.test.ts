// GET /api/v1/leagues/at/:hallId (0237): the leagues played at one hall page,
// for the hall's public page on web and phone. The same leagues "Leagues near
// you" would show for that hall (open or running season, not archived, never
// on a hidden page), by name, public fields only, counted per caller address
// with the search. On PGlite as runout_server; hall pages are written as the
// database owner, as in league-near.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { MAX_LEAGUES_AT_HALL } from "@runout/db/league/near";
import { handleLeague, PUBLIC_READS_PER_MINUTE, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
const HERE = { latitude: 43.6453, longitude: -79.3806 };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data: any; error?: ApiError }; headers: Headers; text: string };

async function setup(over: Partial<LeagueDeps> = {}) {
  const pg = await freshDatabase();
  const logs: unknown[] = [];
  const deps: LeagueDeps = {
    store: pgliteStore(pg),
    league: leagueStoreOver(pgliteConnection(pg)),
    limits: { secret: "test-only limits secret, 32 chars or more" },
    now: () => NOW,
    log: (line) => logs.push(line),
    ...over,
  };
  let ip = 0;
  const call = async (method: string, path: string, body?: unknown, bearer?: string, from?: string): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": from ?? `198.51.100.${(++ip % 250) + 1}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    const res = await handleLeague(new Request(`https://runout.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), headers: res.headers, text };
  };
  const at = (hallId: string, from?: string) => call("GET", `/api/v1/leagues/at/${hallId}`, undefined, undefined, from);
  return { pg, call, at, logs };
}
type Env = Awaited<ReturnType<typeof setup>>;

let hallN = 0;
async function hall(env: Env, extra: { hidden?: boolean; name?: string } = {}): Promise<string> {
  const n = ++hallN;
  const { rows } = await env.pg.query<{ id: string }>(
    `insert into public.venue_profiles (name, address_line, city, city_key, latitude, longitude, phone, email, hidden)
     values ($1, $2, 'Toronto', 'toronto', $3, $4, '416-555-0199', 'owner@hall.test', $5) returning id::text as id`,
    [extra.name ?? `Hall ${n}`, `${n} Queen St W`, HERE.latitude, HERE.longitude + n * 0.001, extra.hidden ?? false],
  );
  return rows[0].id;
}

/** A venue account linked to the hall page (0191), as a hall's owner links it. */
async function linkedAccount(env: Env, hallId: string): Promise<string> {
  const { rows } = await env.pg.query<{ id: string }>("insert into venue.venues (name, timezone) values ('Hall account', 'America/Toronto') returning id::text as id");
  await env.pg.query("update public.venue_profiles set venue_id = $2::uuid where id = $1::uuid", [hallId, rows[0].id]);
  return rows[0].id;
}

/** A league whose hall is venueId, with one season in `status` and one team whose captain gave a phone and email. */
async function league(env: Env, name: string, venueId: string | null, status: "draft" | "open" | "running" | "done" = "open") {
  const made = await env.call("POST", "/api/v1/leagues", { name });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const key = made.body.data.operatorKey as string;
  const id = made.body.data.league.id as string;
  const L = `/api/v1/leagues/${id}`;
  const season = await env.call("POST", `${L}/seasons`, { name: "Winter", startsOn: "2027-01-12", weekday: 2, rosterMin: 2, rosterMax: 4 }, key);
  const S = `${L}/seasons/${season.body.data.season.id}`;
  const div = (await env.call("POST", `${S}/divisions`, { name: "A" }, key)).body.data.division.id;
  if (status !== "draft") {
    assert.equal((await env.call("POST", `${S}/status`, { status: "open" }, key)).status, 200);
    const t = await env.call("POST", `${S}/teams`, { name: `${name} Sharks`, divisionId: div, captain: { name: "Cap Tain", phone: "4165550123", email: "cap@team.test" } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
  }
  if (status === "running" || status === "done") await env.pg.query("update league.seasons set status = $2 where league_id = $1::uuid", [id, status]);
  if (venueId) await env.pg.query("update league.leagues set venue_id = $2::uuid where id = $1::uuid", [id, venueId]);
  return { id, key, seasonId: season.body.data.season.id as string };
}

const names = (r: Sent) => r.body.data.leagues.map((l: { name: string }) => l.name);

test("a hall lists its own leagues taking teams or in play, by name, through the page or its venue account, with no distance", async () => {
  const env = await setup();
  const home = await hall(env, { name: "Shy Lounge" });
  const account = await linkedAccount(env, home);
  const other = await hall(env, { name: "Down The Street" });
  const zed = await league(env, "Zed Monday", home);
  const aces = await league(env, "aces Tuesday", account, "running");
  await league(env, "Draft only", home, "draft");
  await league(env, "Finished", home, "done");
  const archived = await league(env, "Archived", home);
  assert.equal((await env.call("PATCH", `/api/v1/leagues/${archived.id}`, { archived: true }, archived.key)).status, 200);
  await league(env, "Elsewhere", other);
  await league(env, "No hall", null);

  const r = await env.at(home);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(r.body.data), ["leagues"]);
  assert.deepEqual(names(r), ["aces Tuesday", "Zed Monday"], "by name, case ignored; draft, done, archived, other halls' and hall-less leagues stay out");
  assert.deepEqual(r.body.data.leagues.map((l: { id: string }) => l.id), [aces.id, zed.id]);
  for (const l of r.body.data.leagues) {
    assert.equal(l.distanceKm, null);
    assert.equal(l.hall.id, home, "the venue account's league shows under the hall page");
    assert.equal(l.hall.name, "Shy Lounge");
  }
  assert.equal(r.body.data.leagues[0].seasons[0].status, "running");
  assert.equal(r.body.data.leagues[1].seasons[0].teams, 1);
  assert.deepEqual(names(await env.at(other)), ["Elsewhere"]);
});

test("the list matches what Leagues near you shows for the same hall", async () => {
  const env = await setup();
  const home = await hall(env, { name: "Same Hall" });
  await league(env, "One", home);
  await league(env, "Two", home, "running");
  await league(env, "Three", home, "draft");
  const near = await env.call("GET", `/api/v1/leagues/near?city=Toronto&limit=50`);
  const fromNear = near.body.data.results.filter((l: { hall: { id: string } }) => l.hall.id === home);
  const here = (await env.at(home)).body.data.leagues;
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  assert.deepEqual([...here].sort(byId), [...fromNear].sort(byId));
});

test("a hidden hall, an unknown hall and a hall with no leagues answer the same empty list", async () => {
  const env = await setup();
  const hidden = await hall(env, { hidden: true, name: "Secret Hall" });
  await league(env, "Secret League", hidden);
  const hiddenAccount = await linkedAccount(env, hidden);
  await league(env, "Secret By Account", hiddenAccount);
  const empty = await hall(env);
  const bodies = [];
  for (const id of [hidden, empty, "00000000-0000-4000-8000-0000000000ff", hiddenAccount]) {
    const r = await env.at(id);
    assert.equal(r.status, 200, id);
    bodies.push(r.text);
  }
  assert.deepEqual(new Set(bodies).size, 1, "every answer is byte for byte the same");
  assert.deepEqual(JSON.parse(bodies[0]), { data: { leagues: [] } });
  assert.doesNotMatch(bodies.join(""), /Secret/);
});

test("a venue account's id is not a hall page: only the page's own id lists its leagues", async () => {
  const env = await setup();
  const home = await hall(env);
  const account = await linkedAccount(env, home);
  await league(env, "By account", account);
  assert.deepEqual(names(await env.at(home)), ["By account"]);
  assert.deepEqual(names(await env.at(account)), [], "the leagues are listed under the hall page only, once");
});

test("no private field goes out: no key, code, phone, email, player or account id, and no hall contact", async () => {
  const env = await setup();
  const home = await hall(env);
  const account = await linkedAccount(env, home);
  const l = await league(env, "Private check", home);
  const r = await env.at(home);
  const [found] = r.body.data.leagues;
  assert.deepEqual(Object.keys(found).sort(), ["distanceKm", "hall", "id", "name", "seasons"]);
  assert.deepEqual(Object.keys(found.hall).sort(), ["addressLine", "city", "country", "id", "name", "region"]);
  assert.deepEqual(Object.keys(found.seasons[0]).sort(), ["gameType", "id", "name", "rosterMax", "rosterMin", "startsOn", "status", "teams", "weekday"]);
  assert.doesNotMatch(r.text, /phone|email|4165550123|416-555-0199|cap@team|owner@hall|Cap Tain|code|key|hash|player|account/i);
  assert.ok(!r.text.includes(l.key), "no operator key");
  assert.ok(!r.text.includes(account), "not the hall's venue account id");
  const { rows } = await env.pg.query<{ id: string }>("select id::text as id from public.players union all select id::text from league.teams");
  assert.ok(rows.length > 0);
  for (const p of rows) assert.ok(!r.text.includes(p.id), "no player or team id");
  // The request log keeps the route pattern, never the hall.
  const line = env.logs.at(-1) as Record<string, unknown>;
  assert.equal(line.route, "GET /api/v1/leagues/at/:hallId");
  assert.equal(line.leagueId, null);
  assert.doesNotMatch(JSON.stringify(env.logs.at(-1)), new RegExp(home));
});

test(`a hall lists at most ${MAX_LEAGUES_AT_HALL} leagues, by name then id`, async () => {
  const env = await setup();
  const home = await hall(env);
  // Written straight to the tables (as the database owner): 52 leagues through the API would be slow.
  await env.pg.query(
    `with made as (
       insert into league.leagues (name, venue_id) select 'League ' || lpad(i::text, 2, '0'), $1::uuid from generate_series(1, 52) i returning id
     )
     insert into league.seasons (league_id, name, game_type, status, starts_on, weekday, games_per_match)
     select id, 'Winter', '8-ball', 'open', date '2027-01-12', 2, 5 from made`,
    [home],
  );
  const r = await env.at(home);
  assert.equal(r.body.data.leagues.length, MAX_LEAGUES_AT_HALL);
  assert.equal(names(r)[0], "League 01");
  assert.equal(names(r).at(-1), "League 50");
  // The database caps it too, whatever the server asks for.
  const { rows } = await env.pg.query<{ n: number }>("select jsonb_array_length(public.server_league_find_hall($1::uuid, 500)) as n", [home]);
  assert.equal(Number(rows[0].n), 50);
  const { rows: none } = await env.pg.query<{ n: number }>("select jsonb_array_length(public.server_league_find_hall($1::uuid, 0)) as n", [home]);
  assert.equal(Number(none[0].n), 1, "a limit under 1 still answers one, like 0227's");
});

test("each caller address shares the search's reads a minute; another address is not held up", async () => {
  const env = await setup();
  const home = await hall(env);
  const me = "203.0.113.9";
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE - 1; i++) assert.equal((await env.at(home, me)).status, 200, `read ${i + 1}`);
  assert.equal((await env.call("GET", "/api/v1/leagues/near?city=Toronto", undefined, undefined, me)).status, 200, "a search uses the same count");
  const over = await env.at(home, me);
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.equal((await env.at(home, "203.0.113.10")).status, 200);
});

test("a hall id that isn't an id is no route; without the database it answers use-legacy", async () => {
  const env = await setup();
  assert.equal((await env.call("GET", "/api/v1/leagues/at/not-an-id")).status, 404);
  assert.equal((await env.call("POST", `/api/v1/leagues/at/${await hall(env)}`, {})).status, 404, "read only");
  const off = await setup({ store: null });
  assert.equal((await off.at("00000000-0000-4000-8000-000000000001")).body.error?.code, "use-legacy");
});
