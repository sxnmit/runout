// The load routes, GET /api/v1/events/:id (the director's copy) and
// GET /api/v1/events/:id/rev (the revision alone), called through handle()
// against a local Postgres (PGlite) built from the real migrations. The store
// runs as runout_server, so these tests have exactly the deployed server's
// access. Parity with load_event is checked here too, while it lives.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, reportWinner, start, toPublic, upgrade, type Tournament } from "@runout/domain/engine";
import { addTeam, createTeamEvent, toPublic as toPublicTeams, type TeamEvent } from "@runout/domain/teams";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { postgresStore, StoreUnavailable, type Store } from "@runout/db/server";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import { REV_CACHE_CONTROL, type ApiError, type LoadEventReply } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);
const hash = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

let n = 11;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

function tournament(name = "Thursday 9-Ball"): Tournament {
  let t = createTournament({ name, entryFee: 30, houseFee: 5 }, rng);
  for (const player of ["Ann", "Bo", "Cy"]) t = addPlayer(t, { name: player, rating: 600, paid: true }, rng);
  t = start(t, rng);
  const first = t.matches.find((m) => !m.winner);
  return first ? reportWinner(t, first.id, first.a, rng) : t;
}

const teamEvent = (): TeamEvent =>
  addTeam(createTeamEvent({ name: "Triple Threat", teamFee: 180, slCap: 16 }, rng), {
    name: "Breakers",
    captain: "Bo",
    contact: "416-555-0102",
    notes: "pays cash",
    players: [
      { name: "Bo", sl: 5 },
      { name: "Cy", sl: 5 },
      { name: "Di", sl: 5 },
    ],
  }, 100);

/** As format 2 stored a tournament, published whole before private copies existed: no seed. */
function asV2(t: Tournament) {
  const rest: Omit<Tournament, "seed"> & { seed?: string } = { ...t };
  delete rest.seed;
  return { ...rest, v: 2 as const };
}

/** As format 1 stored it: no seed, no draw history. */
function asV1(t: Tournament) {
  const rest: Omit<Tournament, "seed" | "draws"> & Partial<Pick<Tournament, "seed" | "draws">> = { ...t };
  const draws = t.draws;
  delete rest.seed;
  delete rest.draws;
  const bye = draws.at(-1)?.bye;
  return { ...rest, v: 1 as const, byes: bye ? [bye] : [] };
}

const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));

type Reply = { data?: LoadEventReply | { rev: number | null }; error?: ApiError };
type Sent = { status: number; headers: Headers; body: Reply };

/** A store whose every method does `fn`. */
const everyMethod = (fn: () => never | Promise<never>): Store => ({ withEventLocked: fn, loadEvent: fn, readRev: fn, limit: fn, readSignupSummary: fn, withSignupLocked: fn, loadSignups: fn, withSignupAdmin: fn, createVenue: fn, withVenueLocked: fn, withInviteLocked: fn });

async function setup(store?: (pg: PGlite) => Store | null, extra: Partial<Deps> = {}) {
  const pg = await freshDatabase();
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: store ? store(pg) : pgliteStore(pg), limits: { secret: LIMITS_SECRET }, log: (l) => logs.push(l), report: (r) => reports.push(r), ...extra };
  const send = async (method: string, path: string, opts: { key?: string | null; scheme?: string; body?: unknown } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const key = opts.key === undefined ? KEY : opts.key;
    if (key !== null) headers.authorization = `${opts.scheme ?? "Bearer"} ${key}`;
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body }), deps);
    return { status: response.status, headers: response.headers, body: (await response.json()) as Reply };
  };
  const get = (id: string, opts: { key?: string | null; scheme?: string } = {}) => send("GET", `/api/v1/events/${id}`, opts);
  const rev = (id: string, opts: { key?: string | null } = { key: null }) => send("GET", `/api/v1/events/${id}/rev`, opts);
  const put = (id: string, event: unknown, baseRev: number, key = KEY) => send("PUT", `/api/v1/events/${id}`, { key, body: { event, baseRev } });
  /** Writes rows the way an older version of the app or database left them. */
  const insert = async (id: string, state: unknown, priv: unknown, rev: number, keyHash: string | null = hash(KEY)) => {
    await pg.query("insert into public.tournaments (id, state, rev) values ($1, $2::jsonb, $3)", [id, JSON.stringify(state), rev]);
    if (keyHash !== null) {
      await pg.query("insert into public.tournament_keys (id, key_hash, private) values ($1, $2, $3::jsonb)", [id, keyHash, priv === null ? null : JSON.stringify(priv)]);
    }
  };
  const rows = async () =>
    (await pg.query("select t.id, t.state, t.rev, t.updated_at, k.key_hash, k.private, k.last_save_id from public.tournaments t left join public.tournament_keys k on k.id = t.id order by t.id")).rows;
  return { pg, send, get, rev, put, insert, rows, logs, reports };
}

const errorOf = (sent: Sent) => {
  assert.ok(sent.body.error, `expected an error, got ${JSON.stringify(sent.body)}`);
  return sent.body.error;
};
const loaded = (sent: Sent) => {
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return sent.body.data as LoadEventReply;
};

// ---------------------------------------------------------------------------
// GET /api/v1/events/:id
// ---------------------------------------------------------------------------

test("with the right key, the director gets the copy that was saved and its revision", async () => {
  const { get, put, pg } = await setup();
  const t = tournament();
  await put(t.id, t, 0);
  assert.deepEqual(loaded(await get(t.id)), { event: json(t), rev: 1, exactPrivate: true });
  const renamed = { ...t, name: "Renamed", updatedAt: t.updatedAt + 1 };
  await put(t.id, renamed, 1);
  assert.deepEqual(loaded(await get(t.id)), { event: json(renamed), rev: 2, exactPrivate: true });
  await pg.close();
});

test("a team event loads whole, with the contacts, notes and payments only the director sees", async () => {
  const { get, put, pg } = await setup();
  const e = teamEvent();
  await put(e.id, e, 0);
  const got = loaded(await get(e.id));
  assert.deepEqual(got, { event: json(e), rev: 1, exactPrivate: true });
  assert.ok(JSON.stringify(got.event).includes("416-555-0102"));
  await pg.close();
});

test("no key, an unusable key or the key in another scheme is 401 before the database is reached (#156)", async () => {
  const untouchable = everyMethod(() => {
    throw new Error("the database was reached");
  });
  const { get, pg } = await setup(() => untouchable);
  const t = tournament();
  for (const opts of [{ key: null }, { key: "" }, { key: "a".repeat(15) }, { key: "a".repeat(201) }, { key: KEY, scheme: "Basic" }]) {
    const sent = await get(t.id, opts);
    assert.equal(sent.status, 401, JSON.stringify(opts));
    assert.equal(errorOf(sent).code, "no-key");
  }
  await pg.close();
});

test("a key in the address is never read: only the Authorization header carries it", async () => {
  const { get, put, pg } = await setup();
  const t = tournament();
  await put(t.id, t, 0);
  const sent = await get(`${t.id}?k=${KEY}`, { key: null });
  assert.equal(sent.status, 401);
  await pg.close();
});

test("a wrong key and an unknown id get the same 403, and nothing of the event", async () => {
  const { get, put, rows, pg } = await setup();
  const t = tournament();
  await put(t.id, t, 0);
  const before = await rows();
  const wrong = await get(t.id, { key: OTHER_KEY });
  const unknown = await get("nosuchevent1");
  for (const sent of [wrong, unknown]) {
    assert.equal(sent.status, 403);
    assert.equal(errorOf(sent).code, "wrong-key");
    assert.equal(sent.body.data, undefined);
  }
  assert.equal(errorOf(wrong).message, errorOf(unknown).message, "the answer does not say which events exist");
  assert.ok(!JSON.stringify(wrong.body).includes("Ann"));
  assert.deepEqual(await rows(), before, "a load writes nothing");
  await pg.close();
});

test("an event row with no key row can be loaded by nobody", async () => {
  const { get, insert, pg } = await setup();
  const t = tournament();
  await insert(t.id, toPublic(t), null, 1, null);
  assert.equal((await get(t.id)).status, 403);
  await pg.close();
});

test("a malformed id is 400 invalid, never 404, so the client does not take it for a missing route", async () => {
  const { get, rev, pg } = await setup();
  for (const id of ["ABCDEFGH", "short", "a".repeat(17), "has-dash1"]) {
    const sent = await get(id);
    assert.equal(sent.status, 400, id);
    assert.equal(errorOf(sent).code, "invalid");
    assert.equal(errorOf(sent).fields[0].path, "id");
    assert.equal((await rev(id)).status, 400, id);
  }
  await pg.close();
});

test("an event saved before private copies existed opens from its public copy, brought up to date on the server", async () => {
  const { get, insert, pg } = await setup();
  for (const [format, old] of [
    [2, asV2(tournament("Format two"))],
    [1, asV1(tournament("Format one"))],
  ] as const) {
    // Revision 0: the row is older than revisions, too.
    await insert(old.id, old, null, 0);
    const got = loaded(await get(old.id));
    assert.equal(got.rev, 0, `format ${format}`);
    assert.ok(got.event, `format ${format}`);
    assert.deepEqual(got.event, json(upgrade(json(old) as unknown as Tournament)), `format ${format}`);
    assert.equal(got.event.v, 3);
    assert.equal(got.exactPrivate, false);
    assert.equal(got.event.seed, `legacy-${old.id}`);
  }
  await pg.close();
});

test("a private copy saved by an older version is brought up to date on the server", async () => {
  const { get, insert, pg } = await setup();
  const t = tournament();
  await insert(t.id, toPublic(t), asV2(t), 4);
  const got = loaded(await get(t.id));
  assert.deepEqual(got, { event: json(upgrade(json(asV2(t)) as unknown as Tournament)), rev: 4, exactPrivate: false });
  await pg.close();
});

test("a row with no usable director copy answers event null, the reason and the revision, and never the public copy", async () => {
  const { get, insert, pg } = await setup();
  const current = tournament("Current");
  const team = teamEvent();
  const odd = tournament("Odd");
  const broken = tournament("Broken");
  await insert(current.id, toPublic(current), null, 3);
  await insert(team.id, toPublicTeams(team), null, 2);
  await insert(odd.id, toPublic(odd), { ...json(odd), kind: "bracket" }, 5);
  await insert(broken.id, toPublic(broken), "not an event", 6);
  assert.deepEqual(loaded(await get(current.id)), { event: null, rev: 3, unusable: "no-director-copy" });
  assert.deepEqual(loaded(await get(team.id)), { event: null, rev: 2, unusable: "no-director-copy" });
  assert.deepEqual(loaded(await get(odd.id)), { event: null, rev: 5, unusable: "wrong-kind" });
  assert.deepEqual(loaded(await get(broken.id)), { event: null, rev: 6, unusable: "unreadable" });
  await pg.close();
});

test("a team event stored with a date that isn't on the calendar still opens, so its director can fix the date (F11)", async () => {
  const { get, put, insert, pg } = await setup();
  // As a phone build before the date check saved it.
  const old = { ...teamEvent(), date: "2026-02-30" };
  await insert(old.id, toPublicTeams(old), old, 1);
  const got = loaded(await get(old.id));
  assert.deepEqual(got, { event: json(old), rev: 1, exactPrivate: true }, "loads whole, the date as stored");
  // Saving it unchanged is refused, naming the date; with the date fixed it saves.
  const same = await put(old.id, got.event, got.rev);
  assert.equal(same.status, 400);
  assert.deepEqual(errorOf(same).fields, [{ path: "event.date", message: "That date isn't on the calendar. Nothing was saved." }]);
  const fixed = await put(old.id, { ...old, date: "2026-02-28" }, 1);
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.deepEqual(loaded(await get(old.id)), { event: json({ ...old, date: "2026-02-28" }), rev: 2, exactPrivate: true });
  await pg.close();
});

test("a lives screen loading a team event gets it as a team event: the app's own kind check decides", async () => {
  const { get, put, pg } = await setup();
  const e = teamEvent();
  await put(e.id, e, 0);
  assert.equal(loaded(await get(e.id)).event?.kind, "team");
  await pg.close();
});

test("whatever a load gives back saves again through the route", async () => {
  const { get, put, insert, pg } = await setup();
  const old = asV1(tournament("Old night"));
  await insert(old.id, old, null, 0);
  const got = loaded(await get(old.id));
  assert.ok(got.event);
  const sent = await put(old.id, { ...got.event, name: "Opened once, saved" }, got.rev);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(loaded(await get(old.id)).event?.name, "Opened once, saved");
  await pg.close();
});

// ---------------------------------------------------------------------------
// GET /api/v1/events/:id/rev
// ---------------------------------------------------------------------------

test("the revision route gives the number and nothing else, to anyone, and null for an event never saved", async () => {
  const { rev, put, pg } = await setup();
  const t = tournament();
  assert.deepEqual((await rev(t.id)).body, { data: { rev: null } });
  await put(t.id, t, 0);
  await put(t.id, { ...t, name: "Two" }, 1);
  const sent = await rev(t.id);
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body, { data: { rev: 2 } }, "no copy, no name, no key hash");
  assert.deepEqual((await rev(t.id, { key: OTHER_KEY })).body, { data: { rev: 2 } }, "a key, right or wrong, changes nothing");
  assert.deepEqual((await rev(t.id, { key: KEY })).body, { data: { rev: 2 } });
  await pg.close();
});

test("only a successful revision answer may be cached, for 2 seconds at the edge; every load answer is no-store", async () => {
  const { get, rev, put, pg } = await setup();
  const t = tournament();
  await put(t.id, t, 0);
  const ok = await rev(t.id);
  assert.equal(ok.headers.get("cache-control"), REV_CACHE_CONTROL);
  assert.equal(REV_CACHE_CONTROL, "public, max-age=0, s-maxage=2");
  assert.equal(ok.headers.get("vary"), null, "nothing per caller in the cache key");
  assert.equal((await rev("nosuchevent1")).headers.get("cache-control"), REV_CACHE_CONTROL, "never saved is as public as the number");
  assert.equal((await rev("BAD")).headers.get("cache-control"), "no-store", "a refusal is never cached");
  for (const sent of [await get(t.id), await get(t.id, { key: OTHER_KEY }), await get(t.id, { key: null }), await get("BAD")]) {
    assert.equal(sent.headers.get("cache-control"), "no-store", String(sent.status));
    assert.match(sent.headers.get("x-request-id") ?? "", /^req_[a-z0-9]{16}$/);
    assert.equal(sent.headers.get("access-control-allow-origin"), null);
    assert.equal(sent.headers.get("set-cookie"), null);
  }
  await pg.close();
});

test("the revision route refuses any query string with 400 before the database is reached; the plain address still answers and caches", async () => {
  // A query string makes a new edge cache key, so ?x=1 would turn every request into a database call.
  let calls = 0;
  const { send, rev, put, pg } = await setup((db) => {
    const real = pgliteStore(db);
    return { ...real, readRev: (id) => (calls++, real.readRev(id)), loadEvent: (...a) => (calls++, real.loadEvent(...a)) };
  });
  const t = tournament();
  await put(t.id, t, 0);
  calls = 0;
  for (const query of ["?x=1", "?", "?rev=1&t=2", `?id=${t.id}`]) {
    const sent = await send("GET", `/api/v1/events/${t.id}/rev${query}`, { key: null });
    assert.equal(sent.status, 400, query);
    assert.equal(errorOf(sent).code, "invalid", query);
    assert.deepEqual(errorOf(sent).fields, [{ path: "query", message: "none allowed" }], query);
    assert.equal(sent.headers.get("cache-control"), "no-store", `${query}: a refusal is never cached`);
    assert.equal(sent.body.data, undefined, `${query}: no number in a refusal`);
  }
  assert.equal(calls, 0, "no store call for a refused query string");
  const ok = await rev(t.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { data: { rev: 1 } });
  assert.equal(ok.headers.get("cache-control"), REV_CACHE_CONTROL);
  assert.equal(calls, 1, "the plain address reads the revision once");
  await pg.close();
});

// ---------------------------------------------------------------------------
// Off, unreachable, broken
// ---------------------------------------------------------------------------

test("with no database set up here, both routes answer use-legacy in words about loading", async () => {
  const { get, rev, pg } = await setup(() => null);
  const t = tournament();
  for (const sent of [await get(t.id), await rev(t.id)]) {
    assert.equal(sent.status, 503);
    assert.equal(errorOf(sent).code, "use-legacy");
    assert.doesNotMatch(errorOf(sent).message, /saved/);
    assert.equal(sent.headers.get("cache-control"), "no-store");
  }
  await pg.close();
});

test("a database that cannot be reached is 503 unavailable for both routes, never cached, reported by its code", async () => {
  // Nothing listens on port 1.
  const { get, rev, reports, pg } = await setup(() => postgresStore("postgres://runout_server@127.0.0.1:1/postgres"));
  const t = tournament();
  for (const sent of [await get(t.id), await rev(t.id)]) {
    assert.equal(sent.status, 503);
    assert.equal(errorOf(sent).code, "unavailable");
    assert.doesNotMatch(errorOf(sent).message, /saved/);
    assert.equal(sent.headers.get("cache-control"), "no-store");
  }
  assert.deepEqual(
    reports.map(({ route, kind, code }) => ({ route, kind, code })),
    [
      { route: "GET /api/v1/events/:id", kind: "unavailable", code: "ECONNREFUSED" },
      { route: "GET /api/v1/events/:id/rev", kind: "unavailable", code: "ECONNREFUSED" },
    ],
  );
  await pg.close();
});

test("a store failure is 503 or 500 by its kind, with no stored data in the reply or the report", async () => {
  const unavailable = await setup(() => everyMethod(async () => { throw new StoreUnavailable("57014"); }));
  const t = tournament();
  assert.equal((await unavailable.get(t.id)).status, 503);
  await unavailable.pg.close();
  const broken = await setup(() =>
    everyMethod(async () => {
      throw Object.assign(new Error('cannot read "Ann" 416-555-0101'), { code: "XX001" });
    }),
  );
  const sent = await broken.get(t.id);
  assert.equal(sent.status, 500);
  assert.equal(errorOf(sent).code, "internal");
  const text = JSON.stringify([sent.body, broken.reports]);
  for (const secret of ["Ann", "416-555-0101"]) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(broken.reports, [{ requestId: errorOf(sent).requestId, route: "GET /api/v1/events/:id", kind: "internal", code: "XX001" }]);
  await broken.pg.close();
});

test("the request log names each route and the event, never a key or what was loaded", async () => {
  const { get, rev, put, logs, pg } = await setup();
  const t = tournament();
  await put(t.id, t, 0);
  await get(t.id);
  await get(t.id, { key: OTHER_KEY });
  await rev(t.id);
  assert.deepEqual(
    logs.slice(1).map(({ method, route, status, eventId }) => ({ method, route, status, eventId })),
    [
      { method: "GET", route: "GET /api/v1/events/:id", status: 200, eventId: t.id },
      { method: "GET", route: "GET /api/v1/events/:id", status: 403, eventId: t.id },
      { method: "GET", route: "GET /api/v1/events/:id/rev", status: 200, eventId: t.id },
    ],
  );
  const text = JSON.stringify(logs);
  for (const secret of [KEY, OTHER_KEY, hash(KEY), "Ann", "Thursday", t.seed]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Parity with load_event, while it lives
// ---------------------------------------------------------------------------

const kindOf = (copy: object) => ((copy as { kind?: unknown }).kind === "team" ? "team" : "lives");

/**
 * What the app makes of load_event's answer today (apps/events/lib/use-event.ts,
 * fromCloud, with director.tsx's fromLegacyPublic and upgrade for lives).
 */
function appView(answer: { private: unknown; state: unknown } | null, kind: "lives" | "team"): unknown {
  if (!answer) return null;
  const pub = answer.state as Tournament | null;
  const legacy = kind === "lives" && pub ? (pub.v === 3 ? null : upgrade(pub)) : null;
  const raw = (answer.private as Tournament | TeamEvent | null) ?? legacy;
  if (!raw || kindOf(raw) !== kind) return null;
  return kind === "lives" ? upgrade(raw as Tournament) : raw;
}

/** What the app makes of the route's answer: the server has already upgraded it; the kind check stays on the screen. */
function routeView(reply: LoadEventReply | undefined, kind: "lives" | "team"): unknown {
  if (!reply?.event) return null;
  return kindOf(reply.event) === kind ? reply.event : null;
}

test("parity: the route opens every stored shape the way the app opens load_event's answer, at the same revision", async () => {
  const { pg, get } = await setup();
  const lives = tournament("Saved by save_tournament");
  const team = teamEvent();
  const v2 = asV2(tournament("Format two, public only"));
  const v1 = asV1(tournament("Format one, public only"));
  const current = tournament("Current, public only");
  const teamPublic = teamEvent();
  const oldPrivate = tournament("Format two, private");

  // Saved the way today's app saves, through the old function as the public key.
  await pg.exec("set role anon");
  const oldSave = (id: string, state: unknown, priv: unknown, baseRev: number | null) =>
    pg.query("select public.save_tournament($1, $2, $3, $4, $5)", [id, KEY, JSON.stringify(state), priv === null ? null : JSON.stringify(priv), baseRev]);
  await oldSave(lives.id, toPublic(lives), lives, 0);
  await oldSave(lives.id, toPublic(lives), { ...lives, name: "Saved twice" }, 1);
  await oldSave(team.id, toPublicTeams(team), team, 0);
  // Before private copies: the whole state was published and no private copy sent.
  await oldSave(v2.id, v2, null, null);
  await oldSave(v1.id, v1, null, null);
  await oldSave(current.id, toPublic(current), null, 0);
  await oldSave(teamPublic.id, toPublicTeams(teamPublic), null, 0);
  await oldSave(oldPrivate.id, toPublic(oldPrivate), asV2(oldPrivate), 0);
  await pg.exec("reset role");

  const cases: { name: string; id: string; kind: "lives" | "team"; key: string }[] = [
    { name: "lives, private copy", id: lives.id, kind: "lives", key: KEY },
    { name: "team, private copy", id: team.id, kind: "team", key: KEY },
    { name: "format 2, public only", id: v2.id, kind: "lives", key: KEY },
    { name: "format 1, public only", id: v1.id, kind: "lives", key: KEY },
    { name: "current lives, public only", id: current.id, kind: "lives", key: KEY },
    { name: "team, public only", id: teamPublic.id, kind: "team", key: KEY },
    { name: "format 2, private copy", id: oldPrivate.id, kind: "lives", key: KEY },
    { name: "team opened on a lives screen", id: team.id, kind: "lives", key: KEY },
    { name: "lives opened on a team screen", id: lives.id, kind: "team", key: KEY },
    { name: "wrong key", id: lives.id, kind: "lives", key: OTHER_KEY },
    { name: "unknown id", id: "nosuchevent1", kind: "lives", key: KEY },
  ];
  for (const c of cases) {
    await pg.exec("set role anon");
    let answer: { private: unknown; state: unknown; rev: number } | null = null;
    try {
      answer = (await pg.query<{ e: { private: unknown; state: unknown; rev: number } }>("select public.load_event($1, $2) as e", [c.id, c.key])).rows[0].e;
    } catch {
      answer = null;
    }
    await pg.exec("reset role");
    const sent = await get(c.id, { key: c.key });
    if (answer === null) {
      assert.equal(sent.status, 403, `${c.name}: load_event refused, so does the route`);
      continue;
    }
    const reply = loaded(sent);
    assert.equal(reply.rev, answer.rev, `${c.name}: same revision`);
    assert.deepEqual(routeView(reply, c.kind), json(appView(answer, c.kind)), `${c.name}: same copy on screen`);
  }
  await pg.close();
});

// ---------------------------------------------------------------------------
// Loads during saves
// ---------------------------------------------------------------------------

test("200 loads during 20 saves never pair a revision with another revision's copy", async () => {
  const { get, put, pg } = await setup();
  const t = tournament("Night 1");
  await put(t.id, t, 0);
  // Each save goes out with ten loads beside it. PGlite runs one transaction
  // at a time, so this checks the pairing at every point between saves; the
  // Postgres 16 races check it with loads truly in parallel.
  const loads: ReturnType<typeof get>[] = [];
  for (let rev = 1; rev <= 20; rev++) {
    for (let i = 0; i < 10; i++) loads.push(get(t.id));
    const sent = await put(t.id, { ...t, name: `Night ${rev + 1}`, updatedAt: t.updatedAt + rev }, rev);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
  }
  const answers = await Promise.all(loads);
  assert.equal(answers.length, 200);
  const seen = new Set<number>();
  for (const sent of answers) {
    const reply = loaded(sent);
    assert.equal(reply.event?.name, `Night ${reply.rev}`, "the copy is the one stored as that revision");
    seen.add(reply.rev);
  }
  assert.ok(seen.size > 1, "the loads really ran between saves");
  assert.equal(loaded(await get(t.id)).rev, 21);
  await pg.close();
});
