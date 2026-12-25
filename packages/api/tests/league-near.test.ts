// GET /api/v1/leagues/near (0227): leagues with a season taking teams or in
// play, by their hall's location, nearest first, or by the hall's city; paged;
// public fields only; counted per caller address like the venue finder. On
// PGlite as runout_server, with hall pages written as the database owner (the
// server can't write them without a venue staff account, and that isn't what
// this tests).

import test from "node:test";
import assert from "node:assert/strict";
import { freshDatabase, pgliteConnection, pgliteStore } from "@runout/db/local";
import { leagueStoreOver } from "@runout/db/league";
import { MAX_RADIUS_KM } from "@runout/domain/venue-finder";
import { handleLeague, PUBLIC_READS_PER_MINUTE, type LeagueDeps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const NOW = Date.UTC(2027, 0, 5, 18);
// Toronto's Union Station: the searched point.
const HERE = { latitude: 43.6453, longitude: -79.3806 };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data: any; error?: ApiError }; headers: Headers };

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
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  const near = (q: Record<string, string | number>, from?: string) =>
    call("GET", `/api/v1/leagues/near?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString()}`, undefined, undefined, from);
  return { pg, call, near, logs };
}
type Env = Awaited<ReturnType<typeof setup>>;

let hallN = 0;
/** A hall page `km` east of HERE (about 0.0124 degrees of longitude per km at this latitude). */
async function hall(env: Env, km: number, extra: { city?: string; hidden?: boolean; name?: string } = {}): Promise<string> {
  const n = ++hallN;
  const city = extra.city ?? "Toronto";
  const { rows } = await env.pg.query<{ id: string }>(
    `insert into public.venue_profiles (name, address_line, city, city_key, latitude, longitude, phone, email, hidden)
     values ($1, $2, $3, lower($3), $4, $5, '416-555-0199', 'owner@hall.test', $6) returning id::text as id`,
    [extra.name ?? `Hall ${n}`, `${n} Queen St W`, city, HERE.latitude, HERE.longitude + km / (111.32 * Math.cos((HERE.latitude * Math.PI) / 180)), extra.hidden ?? false],
  );
  return rows[0].id;
}

/** A league at the hall (league.venue_id), with one season in `status` and one team whose captain gave a phone and email. */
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

test("leagues near a point come nearest first, with distance, hall and open or running seasons only", async () => {
  const env = await setup();
  const far = await league(env, "Far", await hall(env, 20));
  const near = await league(env, "Near", await hall(env, 2));
  const mid = await league(env, "Mid", await hall(env, 8), "running");
  await league(env, "Draft only", await hall(env, 1), "draft");
  await league(env, "Finished", await hall(env, 1), "done");
  await league(env, "No hall", null);
  const archived = await league(env, "Archived", await hall(env, 1));
  assert.equal((await env.call("PATCH", `/api/v1/leagues/${archived.id}`, { archived: true }, archived.key)).status, 200);
  await league(env, "Hidden hall", await hall(env, 1, { hidden: true }));

  const r = await env.near({ ...HERE, radiusKm: 25 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get("cache-control"), "no-store");
  const d = r.body.data;
  assert.equal(d.mode, "near");
  assert.equal(d.radiusKm, 25);
  assert.deepEqual(d.results.map((l: { name: string }) => l.name), ["Near", "Mid", "Far"]);
  assert.deepEqual(d.results.map((l: { id: string }) => l.id), [near.id, mid.id, far.id]);
  const [a, b, c] = d.results.map((l: { distanceKm: number }) => l.distanceKm);
  assert.ok(Math.abs(a - 2) < 0.05 && Math.abs(b - 8) < 0.05 && Math.abs(c - 20) < 0.1, `distances ${a}, ${b}, ${c}`);
  assert.equal(d.results[1].seasons[0].status, "running");
  assert.deepEqual(Object.keys(d.results[0].seasons[0]).sort(), ["gameType", "id", "name", "rosterMax", "rosterMin", "startsOn", "status", "teams", "weekday"]);
  assert.equal(d.results[0].seasons[0].teams, 1);
  assert.equal(d.results[0].seasons[0].weekday, 2);
  assert.equal(d.nextOffset, null);

  // A smaller radius leaves the far one out.
  const small = await env.near({ ...HERE, radiusKm: 10 });
  assert.deepEqual(small.body.data.results.map((l: { name: string }) => l.name), ["Near", "Mid"]);
});

test("the radius defaults to the finder's and is capped at its limit; a bad point or radius is refused", async () => {
  const env = await setup();
  await league(env, "At 30 km", await hall(env, 30));
  const plain = await env.near(HERE);
  assert.equal(plain.status, 200);
  assert.equal(plain.body.data.radiusKm, 25);
  assert.deepEqual(plain.body.data.results, [], "30 km is past the 25 km default");
  assert.equal((await env.near({ ...HERE, radiusKm: MAX_RADIUS_KM })).body.data.results.length, 1);
  for (const radiusKm of [MAX_RADIUS_KM + 1, 0, "ten", 1e9]) {
    const r = await env.near({ ...HERE, radiusKm });
    assert.equal(r.status, 400, `radius ${radiusKm}`);
    assert.equal(r.body.error?.code, "invalid");
    assert.equal(r.body.error?.fields[0]?.path, "radiusKm");
  }
  assert.equal((await env.near({ latitude: 91, longitude: 0 })).status, 400);
  assert.equal((await env.near({ latitude: 43.6 })).status, 400, "a latitude needs a longitude");
  const none = await env.near({});
  assert.equal(none.status, 400);
  assert.equal(none.body.error?.fields[0]?.path, "city");
  assert.match(none.body.error?.message ?? "", /leagues near you/);
});

test("pages follow on without overlap, nextOffset says when more follow, and page size and start are capped", async () => {
  const env = await setup();
  // Two leagues at the same hall share a distance: the league id keeps the order steady.
  const shared = await hall(env, 3);
  for (let i = 0; i < 5; i++) await league(env, `L${i}`, i < 2 ? shared : await hall(env, 4 + i));
  const all = (await env.near({ ...HERE, limit: 50 })).body.data.results.map((l: { id: string }) => l.id);
  assert.equal(all.length, 5);

  const p1 = await env.near({ ...HERE, limit: 2 });
  assert.equal(p1.body.data.nextOffset, 2);
  const p2 = await env.near({ ...HERE, limit: 2, offset: 2 });
  assert.equal(p2.body.data.nextOffset, 4);
  const p3 = await env.near({ ...HERE, limit: 2, offset: 4 });
  assert.equal(p3.body.data.nextOffset, null);
  assert.equal(p3.body.data.results.length, 1);
  const paged = [p1, p2, p3].flatMap((p) => p.body.data.results.map((l: { id: string }) => l.id));
  assert.deepEqual(paged, all, "the pages, joined, are the whole list in the same order");

  assert.equal((await env.near({ ...HERE, limit: 2, offset: 5 })).body.data.results.length, 0);
  for (const [k, v] of [["limit", 51], ["limit", 0], ["offset", -1], ["offset", 1001], ["limit", "2.5"]] as const) {
    const r = await env.near({ ...HERE, [k]: v });
    assert.equal(r.status, 400, `${k}=${v}`);
    assert.equal(r.body.error?.fields[0]?.path, k);
  }
  assert.equal((await env.near({ ...HERE, limit: 50, offset: 1000 })).status, 200);
});

test("a city search finds leagues by their hall's city, in hall name order, with no distance", async () => {
  const env = await setup();
  await league(env, "Zed League", await hall(env, 5, { name: "Bank Shot" }));
  await league(env, "Alpha League", await hall(env, 50, { name: "Corner Pocket" }));
  await league(env, "Elsewhere", await hall(env, 1, { city: "Hamilton" }));
  const r = await env.near({ city: "  toronto " });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.mode, "city");
  assert.deepEqual(r.body.data.results.map((l: { name: string }) => l.name), ["Zed League", "Alpha League"]);
  assert.deepEqual(r.body.data.results.map((l: { distanceKm: null }) => l.distanceKm), [null, null]);
  assert.equal(r.body.data.results[0].hall.city, "Toronto");
  // A location wins over a city when both are sent, as on the venue finder.
  assert.equal((await env.near({ city: "Hamilton", ...HERE, radiusKm: 2 })).body.data.mode, "near");
});

test("a league whose hall is a venue account finds the hall page linked to it (0191)", async () => {
  const env = await setup();
  const page = await hall(env, 6, { name: "Linked Hall" });
  const { rows } = await env.pg.query<{ id: string }>("insert into venue.venues (name, timezone) values ('Linked Hall account', 'America/Toronto') returning id::text as id");
  await env.pg.query("update public.venue_profiles set venue_id = $2::uuid where id = $1::uuid", [page, rows[0].id]);
  const l = await league(env, "By account", rows[0].id);
  const r = await env.near(HERE);
  assert.deepEqual(r.body.data.results.map((x: { id: string; hall: { id: string; name: string } }) => [x.id, x.hall.id, x.hall.name]), [[l.id, page, "Linked Hall"]]);
});

test("no private field goes out: no key, code, phone, email, player or account id, and no hall contact", async () => {
  const env = await setup();
  const l = await league(env, "Private check", await hall(env, 2));
  const text = JSON.stringify((await env.near(HERE)).body);
  const result = (await env.near(HERE)).body.data.results[0];
  assert.deepEqual(Object.keys(result).sort(), ["distanceKm", "hall", "id", "name", "seasons"]);
  assert.deepEqual(Object.keys(result.hall).sort(), ["addressLine", "city", "country", "id", "name", "region"]);
  assert.doesNotMatch(text, /phone|email|4165550123|416-555-0199|cap@team|owner@hall|Cap Tain|code|key|hash|player|account/i);
  assert.ok(!text.includes(l.key), "no operator key");
  const { rows } = await env.pg.query<{ id: string }>("select id::text as id from public.players");
  assert.ok(rows.length > 0);
  for (const p of rows) assert.ok(!text.includes(p.id), "no player id");
  // The request log keeps the route pattern, never the searched point.
  assert.ok(env.logs.length > 0);
  assert.doesNotMatch(JSON.stringify(env.logs.at(-1)), /43\.6|79\.3|latitude/);
});

test(`each caller address gets ${PUBLIC_READS_PER_MINUTE} searches a minute, as on the venue finder; others are not held up`, async () => {
  const env = await setup();
  const me = "203.0.113.7";
  for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
    const r = await env.near(HERE, me);
    assert.equal(r.status, 200, `search ${i + 1}`);
  }
  const over = await env.near(HERE, me);
  assert.equal(over.status, 429);
  assert.equal(over.body.error?.code, "rate-limited");
  assert.match(over.body.error?.message ?? "", /league searches/);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.equal((await env.near(HERE, "203.0.113.8")).status, 200, "another address still searches");
  // The count is the search's own: a public league page read from the same address is not refused.
  const l = await league(env, "Still readable", null);
  assert.equal((await env.call("GET", `/api/v1/leagues/${l.id}`, undefined, undefined, me)).status, 200);
});

test("without the database or the limits' secret the search answers use-legacy", async () => {
  const env = await setup({ store: null });
  assert.equal((await env.near(HERE)).body.error?.code, "use-legacy");
  const env2 = await setup({ limits: null });
  assert.equal((await env2.near(HERE)).body.error?.code, "use-legacy");
});

test("a city search leaves out a hidden hall, an archived league and a league with no open or running season", async () => {
  const env = await setup();
  const shown = await league(env, "Shown", await hall(env, 3, { name: "A Hall" }));
  await league(env, "Hidden hall", await hall(env, 3, { name: "B Hall", hidden: true }));
  const archived = await league(env, "Archived", await hall(env, 3, { name: "C Hall" }));
  assert.equal((await env.call("PATCH", `/api/v1/leagues/${archived.id}`, { archived: true }, archived.key)).status, 200);
  await league(env, "Draft only", await hall(env, 3, { name: "D Hall" }), "draft");
  await league(env, "Finished", await hall(env, 3, { name: "E Hall" }), "done");
  const r = await env.near({ city: "Toronto" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.results.map((l: { id: string }) => l.id), [shown.id]);
  assert.doesNotMatch(JSON.stringify(r.body), /B Hall|Hidden hall|Archived|Draft only|Finished/);
});

for (const mode of ["near", "city"] as const) {
  test(`a league's draft and finished seasons never show beside its open one (${mode} search)`, async () => {
    const env = await setup();
    const l = await league(env, "Two seasons", await hall(env, 2));
    // A second season, left in draft, and a third marked done: neither may go out.
    const draft = await env.call("POST", `/api/v1/leagues/${l.id}/seasons`, { name: "Spring draft", startsOn: "2027-04-06", weekday: 2, rosterMin: 2, rosterMax: 4 }, l.key);
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const done = await env.call("POST", `/api/v1/leagues/${l.id}/seasons`, { name: "Fall done", startsOn: "2026-09-01", weekday: 2, rosterMin: 2, rosterMax: 4 }, l.key);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    await env.pg.query("update league.seasons set status = 'done' where id = $1::uuid", [done.body.data.season.id]);
    const r = await env.near(mode === "near" ? HERE : { city: "Toronto" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.results.length, 1);
    assert.deepEqual(r.body.data.results[0].seasons.map((s: { id: string; status: string }) => [s.id, s.status]), [[l.seasonId, "open"]]);
    assert.doesNotMatch(JSON.stringify(r.body), /Spring draft|Fall done/);
  });
}

test("a withdrawn team is not counted in a season's teams", async () => {
  const env = await setup();
  const l = await league(env, "Counts", await hall(env, 2));
  const S = `/api/v1/leagues/${l.id}/seasons/${l.seasonId}`;
  const { rows } = await env.pg.query<{ id: string }>("select id::text as id from league.divisions where season_id = $1::uuid", [l.seasonId]);
  for (const [name, phone] of [["Second", "4165550124"], ["Third", "4165550125"]]) {
    const t = await env.call("POST", `${S}/teams`, { name, divisionId: rows[0].id, captain: { name: `Cap ${name}`, phone } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
  }
  const before = await env.near(HERE);
  assert.equal(before.body.data.results[0].seasons[0].teams, 3);
  await env.pg.query("update league.teams set withdrawn_at = now() where season_id = $1::uuid and name = 'Third'", [l.seasonId]);
  const after = await env.near(HERE);
  assert.equal(after.body.data.results[0].seasons[0].teams, 2, "the withdrawn team is left out of the count");
  assert.equal((await env.near({ city: "Toronto" })).body.data.results[0].seasons[0].teams, 2);
});
