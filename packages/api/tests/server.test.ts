// The save route, PUT /api/v1/events/:id, called through handle() against a
// local Postgres (PGlite) built from the real migrations. The store runs as
// runout_server, so these tests have exactly the deployed server's access.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, toPublic, type Tournament } from "@runout/domain/engine";
import { addTeam, createTeamEvent, toPublic as toPublicTeams, type TeamEvent } from "@runout/domain/teams";
import { MAX_SAVE_BYTES } from "@runout/domain/save";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { postgresStore, StoreUnavailable, type Store } from "@runout/db/server";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);
const hash = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

let n = 0;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
const tournament = (): Tournament => addPlayer(createTournament({ name: "Thursday 9-Ball", entryFee: 30, houseFee: 5 }, rng), { name: "Ann", rating: 600, paid: true }, rng);
const teamEvent = (): TeamEvent =>
  addTeam(createTeamEvent({ name: "Triple Threat", teamFee: 180, slCap: 16 }, rng), { name: "Breakers", captain: "Bo", contact: "416-555-0102", notes: "pays cash", players: [
    { name: "Bo", sl: 5 },
    { name: "Cy", sl: 5 },
    { name: "Di", sl: 5 },
  ] }, 100);

type Sent = { status: number; headers: Headers; body: { data?: { rev: number }; error?: ApiError } };

async function setup(store?: (pg: PGlite) => Store | null, extra: Partial<Deps> = {}) {
  const pg = await freshDatabase();
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: store ? store(pg) : pgliteStore(pg), limits: { secret: LIMITS_SECRET }, log: (l) => logs.push(l), report: (r) => reports.push(r), ...extra };
  const put = async (
    id: string,
    body: unknown,
    opts: { key?: string | null; saveId?: string; raw?: string; method?: string; path?: string; contentType?: string | null; scheme?: string } = {},
  ): Promise<Sent> => {
    const headers: Record<string, string> = {};
    const contentType = opts.contentType === undefined ? "application/json" : opts.contentType;
    if (contentType !== null) headers["content-type"] = contentType;
    const key = opts.key === undefined ? KEY : opts.key;
    if (key !== null) headers.authorization = `${opts.scheme ?? "Bearer"} ${key}`;
    if (opts.saveId) headers["idempotency-key"] = opts.saveId;
    const method = opts.method ?? "PUT";
    const request = new Request(`http://localhost${opts.path ?? `/api/v1/events/${id}`}`, {
      method,
      headers,
      body: method === "GET" ? undefined : (opts.raw ?? JSON.stringify(body)),
    });
    const response = await handle(request, deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const row = async (id: string) => {
    const { rows } = await pg.query<{ state: Record<string, unknown>; rev: number; key_hash: string; private: Record<string, unknown>; last_save_id: string | null; updated_at: string }>(
      `select t.state, t.rev, t.updated_at, k.key_hash, k.private, k.last_save_id
         from public.tournaments t join public.tournament_keys k on k.id = t.id where t.id = $1`,
      [id],
    );
    return rows[0];
  };
  return { pg, put, row, logs, reports };
}

/** A store whose every method does `fn`. */
const everyMethod = (fn: () => never | Promise<never>): Store => ({ withEventLocked: fn, loadEvent: fn, readRev: fn, limit: fn, readSignupSummary: fn, withSignupLocked: fn, loadSignups: fn, withSignupAdmin: fn, createVenue: fn, withVenueLocked: fn, withInviteLocked: fn });

const errorOf = (sent: Sent) => {
  assert.ok(sent.body.error, `expected an error, got ${JSON.stringify(sent.body)}`);
  return sent.body.error;
};

test("the first save creates the event: both copies, the key's hash, revision 1", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  const sent = await put(t.id, { event: t, baseRev: 0 }, { saveId: "save-0001" });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body, { data: { rev: 1 } });
  const stored = await row(t.id);
  assert.equal(stored.rev, 1);
  assert.equal(stored.key_hash, hash(KEY), "the same SHA-256 hex save_tournament stores");
  assert.deepEqual(stored.private, JSON.parse(JSON.stringify(t)));
  assert.deepEqual(stored.state, JSON.parse(JSON.stringify(toPublic(t))), "the server builds the public copy");
  assert.equal(stored.last_save_id, "save-0001");
  // The save trigger still writes player rows, as for the old function.
  const players = await pg.query<{ name: string }>("select name from public.registrations where event_id = $1", [t.id]);
  assert.deepEqual(players.rows.map((r) => r.name), ["Ann"]);
  await pg.close();
});

test("a save based on the stored revision is the next revision; an older one is stale and changes nothing", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  await put(t.id, { event: t, baseRev: 0 });
  const renamed = { ...t, name: "Renamed", updatedAt: t.updatedAt + 1 };
  assert.deepEqual((await put(t.id, { event: renamed, baseRev: 1 })).body, { data: { rev: 2 } });
  assert.equal((await row(t.id)).private.name, "Renamed");

  const late = await put(t.id, { event: { ...t, name: "Late" }, baseRev: 1 });
  assert.equal(late.status, 409);
  assert.equal(errorOf(late).code, "stale");
  assert.equal(errorOf(late).rev, 2, "the reply says which revision to pull");
  const ahead = await put(t.id, { event: { ...t, name: "Ahead" }, baseRev: 7 });
  assert.equal(ahead.status, 409);
  const stored = await row(t.id);
  assert.equal(stored.rev, 2);
  assert.equal(stored.private.name, "Renamed");
  await pg.close();
});

test("a team event saves, and its public copy holds no contacts, notes or payments", async () => {
  const { put, row, pg } = await setup();
  const e = teamEvent();
  assert.equal((await put(e.id, { event: e, baseRev: 0 })).status, 200);
  const stored = await row(e.id);
  assert.deepEqual(stored.state, JSON.parse(JSON.stringify(toPublicTeams(e))));
  const text = JSON.stringify(stored.state);
  for (const secret of ["416-555-0102", "pays cash", "otherCosts", '"paid"']) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

test("no key, an unusable key, or a wrong key is refused before anything is written", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  await put(t.id, { event: t, baseRev: 0 });
  const before = await row(t.id);
  for (const key of [null, "", "short", "a".repeat(15), "a".repeat(201)]) {
    const sent = await put(t.id, { event: { ...t, name: "Taken" }, baseRev: 1 }, { key });
    assert.equal(sent.status, 401, `key ${JSON.stringify(key)}`);
    assert.equal(errorOf(sent).code, "no-key");
  }
  const wrong = await put(t.id, { event: { ...t, name: "Taken" }, baseRev: 1 }, { key: OTHER_KEY });
  assert.equal(wrong.status, 403);
  assert.equal(errorOf(wrong).code, "wrong-key");
  assert.deepEqual(await row(t.id), before, "both rows exactly as they were");
  await pg.close();
});

test("a missing key is refused without touching the database (#156)", async () => {
  const untouchable = everyMethod(() => {
    throw new Error("the database was reached");
  });
  const { put, pg } = await setup(() => untouchable);
  const t = tournament();
  const sent = await put(t.id, { event: t, baseRev: 0 }, { key: null });
  assert.equal(sent.status, 401);
  await pg.close();
});

test("an event row with no key row can be saved by nobody", async () => {
  const { put, pg } = await setup();
  const t = tournament();
  await pg.query("insert into public.tournaments (id, state) values ($1, $2)", [t.id, JSON.stringify(toPublic(t))]);
  const sent = await put(t.id, { event: t, baseRev: 0 });
  assert.equal(sent.status, 403);
  assert.equal(errorOf(sent).code, "wrong-key");
  await pg.close();
});

test("the event in the body must be the one in the address, and a full director's copy", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  const other = await put("other123", { event: t, baseRev: 0 });
  assert.equal(other.status, 400);
  assert.deepEqual(errorOf(other).fields, [{ path: "event.id", message: "The event does not match its id. Nothing was saved." }]);
  const publicCopy = await put(t.id, { event: toPublic(t), baseRev: 0 });
  assert.equal(publicCopy.status, 400);
  assert.match(errorOf(publicCopy).message, /director's full copy/);
  const e = teamEvent();
  assert.equal((await put(e.id, { event: toPublicTeams(e), baseRev: 0 })).status, 400);
  assert.equal((await put(t.id, { event: { ...t, matches: "none" }, baseRev: 0 })).status, 400);
  assert.equal(await row(t.id), undefined, "nothing was created");
  await pg.close();
});

test("a bad id, bad JSON, an unknown field or a bad base revision is refused with the field named", async () => {
  const { put, pg } = await setup();
  const t = tournament();
  const badId = await put("BAD-ID", { event: t, baseRev: 0 });
  assert.equal(badId.status, 400);
  assert.equal(errorOf(badId).fields[0].path, "id");
  assert.equal((await put(t.id, null, { raw: "{not json" })).status, 400);
  const extra = await put(t.id, { event: t, baseRev: 0, state: toPublic(t) });
  assert.equal(extra.status, 400, "clients no longer send a public copy, and unknown fields are refused");
  for (const baseRev of [-1, 1.5, "0", null, 2147483647]) {
    const sent = await put(t.id, { event: t, baseRev });
    assert.equal(sent.status, 400, `baseRev ${JSON.stringify(baseRev)}`);
    assert.equal(errorOf(sent).fields[0].path, "baseRev");
  }
  for (const event of [null, [], "event", 3]) assert.equal((await put(t.id, { event, baseRev: 0 })).status, 400, JSON.stringify(event));
  const badSaveId = await put(t.id, { event: t, baseRev: 0 }, { saveId: "no spaces allowed" });
  assert.equal(badSaveId.status, 400);
  assert.equal(errorOf(badSaveId).fields[0].path, "Idempotency-Key");
  await pg.close();
});

test("a body at the limit (265,000 bytes, under save_tournament's own cap) is taken, one byte more is 413", async () => {
  const { put, pg } = await setup();
  const t = tournament();
  const sized = (bytes: number) => {
    const shell = JSON.stringify({ event: { ...t, notes: "" }, baseRev: 0 });
    return JSON.stringify({ event: { ...t, notes: "n".repeat(bytes - Buffer.byteLength(shell)) }, baseRev: 0 });
  };
  assert.equal(Buffer.byteLength(sized(MAX_SAVE_BYTES)), MAX_SAVE_BYTES);
  assert.equal((await put(t.id, null, { raw: sized(MAX_SAVE_BYTES) })).status, 200);
  const over = await put(t.id, null, { raw: sized(MAX_SAVE_BYTES + 1) });
  assert.equal(over.status, 413);
  assert.equal(errorOf(over).code, "too-large");
  // The old function takes what the route took, so turning the route off never strands an event.
  await pg.exec("set role anon");
  const atLimit = JSON.parse(sized(MAX_SAVE_BYTES)).event;
  const { rows } = await pg.query<{ r: { status: string } }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
    t.id,
    KEY,
    JSON.stringify(toPublic(atLimit)),
    JSON.stringify(atLimit),
    1,
  ]);
  assert.equal(rows[0].r.status, "saved");
  await pg.exec("reset role");
  await pg.close();
});

test("a retry of a save whose reply was lost is answered again and writes nothing", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  await put(t.id, { event: t, baseRev: 0 }, { saveId: "first-save" });
  assert.deepEqual((await put(t.id, { event: t, baseRev: 0 }, { saveId: "first-save" })).body, { data: { rev: 1 } }, "a lost first save");
  const next = { ...t, name: "Second" };
  await put(t.id, { event: next, baseRev: 1 }, { saveId: "second-save" });
  const before = await row(t.id);
  for (let i = 0; i < 5; i++) {
    const sent = await put(t.id, { event: next, baseRev: 1 }, { saveId: "second-save" });
    assert.deepEqual(sent.body, { data: { rev: 2 } });
  }
  assert.deepEqual(await row(t.id), before, "not written again: same revision, same time");
  // Without a save id the same retry is a conflict, as with the old function.
  assert.equal((await put(t.id, { event: next, baseRev: 1 })).status, 409);
  await pg.close();
});

test("the last save id sent again with a different body is refused with 422, never answered as saved", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  await put(t.id, { event: t, baseRev: 0 }, { saveId: "first-save" });
  const before = await row(t.id);
  const sent = await put(t.id, { event: { ...t, name: "Changed since" }, baseRev: 0 }, { saveId: "first-save" });
  assert.equal(sent.status, 422);
  assert.equal(errorOf(sent).code, "save-id-reused");
  assert.equal(errorOf(sent).rev, 1);
  assert.match(errorOf(sent).message, /Nothing was saved/);
  assert.deepEqual(await row(t.id), before, "nothing written");
  // The same body under that id is still a replay.
  assert.deepEqual((await put(t.id, { event: t, baseRev: 0 }, { saveId: "first-save" })).body, { data: { rev: 1 } });
  await pg.close();
});

test("a body not sent as JSON is 415 and nothing is read or saved; the Bearer scheme is matched in any case", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  const raw = JSON.stringify({ event: t, baseRev: 0 });
  for (const type of [null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonx"]) {
    const sent = await put(t.id, null, { raw, contentType: type });
    assert.equal(sent.status, 415, String(type));
    assert.equal(errorOf(sent).code, "unsupported-media-type");
  }
  assert.equal(await row(t.id), undefined, "nothing saved");
  // A missing key is still answered first.
  assert.equal((await put(t.id, null, { raw, contentType: "text/plain", key: null })).status, 401);
  assert.equal((await put(t.id, null, { raw, contentType: "Application/JSON; charset=UTF-8", scheme: "bearer" })).status, 200);
  assert.equal((await put(t.id, { event: t, baseRev: 1 }, { scheme: "BEARER" })).status, 200);
  await pg.close();
});

test("a save the app sent wrongly is refused in plain words a director can read (#206)", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  const media = await put(t.id, null, { raw: JSON.stringify({ event: t, baseRev: 0 }), contentType: "text/plain" });
  assert.equal(media.status, 415);
  assert.equal(errorOf(media).message, "This app sent the save in a form the server can't read. Nothing was saved.");
  const saveId = await put(t.id, { event: t, baseRev: 0 }, { saveId: "no spaces allowed" });
  assert.equal(saveId.status, 400);
  assert.equal(errorOf(saveId).message, "This app sent the save without a usable save id. Nothing was saved.");
  const shape = await put(t.id, { event: t });
  assert.equal(shape.status, 400);
  assert.equal(errorOf(shape).message, "This app sent a save the server can't read. Nothing was saved.");
  for (const sent of [media, saveId, shape]) assert.doesNotMatch(errorOf(sent).message, /JSON|expected shape|not valid/);
  assert.equal(await row(t.id), undefined, "nothing saved");
  await pg.close();
});

test("the old function and the route save the same event in turn, and their revisions stay in step", async () => {
  const { put, row, pg } = await setup();
  const t = tournament();
  const oldSave = async (event: Tournament, baseRev: number) => {
    await pg.exec("set role anon");
    const { rows } = await pg.query<{ r: { status: string; rev: number } }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
      t.id,
      KEY,
      JSON.stringify(toPublic(event)),
      JSON.stringify(event),
      baseRev,
    ]);
    await pg.exec("reset role");
    return rows[0].r;
  };
  assert.deepEqual(await oldSave(t, 0), { status: "saved", rev: 1 });
  assert.deepEqual((await put(t.id, { event: { ...t, name: "Route 2" }, baseRev: 1 }, { saveId: "route-two" })).body, { data: { rev: 2 } });
  assert.deepEqual(await oldSave({ ...t, name: "Old 3" }, 2), { status: "saved", rev: 3 });
  assert.deepEqual((await put(t.id, { event: { ...t, name: "Route 4" }, baseRev: 3 })).body, { data: { rev: 4 } });
  assert.deepEqual(await oldSave({ ...t, name: "Old late" }, 3), { status: "stale", rev: 4 });
  // A retry of the route's save after the old function saved on top of it is stale, not a replay.
  assert.equal((await put(t.id, { event: { ...t, name: "Route 2" }, baseRev: 1 }, { saveId: "route-two" })).status, 409);
  assert.equal((await row(t.id)).private.name, "Route 4");
  await pg.close();
});

test("parity: the route answers every case the way save_tournament does", async () => {
  const t = tournament();
  type Case = { name: string; key: string; event: unknown; baseRev: number };
  const cases: Case[] = [
    { name: "create", key: KEY, event: t, baseRev: 0 },
    { name: "update", key: KEY, event: { ...t, name: "Two" }, baseRev: 1 },
    { name: "stale (behind)", key: KEY, event: { ...t, name: "Behind" }, baseRev: 1 },
    { name: "stale (ahead)", key: KEY, event: { ...t, name: "Ahead" }, baseRev: 9 },
    { name: "stale (zero)", key: KEY, event: { ...t, name: "Zero" }, baseRev: 0 },
    { name: "wrong key", key: OTHER_KEY, event: { ...t, name: "Taken" }, baseRev: 2 },
    { name: "short key", key: "a".repeat(15), event: t, baseRev: 2 },
    { name: "id differs", key: KEY, event: { ...t, id: "other123" }, baseRev: 2 },
    { name: "update again", key: KEY, event: { ...t, name: "Three" }, baseRev: 2 },
  ];
  // Outcomes in common words: saved N, stale N, or refused.
  const viaRoute = await setup();
  const routeOutcomes = [];
  for (const c of cases) {
    const sent = await viaRoute.put(t.id, { event: c.event, baseRev: c.baseRev }, { key: c.key });
    routeOutcomes.push(sent.status === 200 ? `saved ${sent.body.data?.rev}` : sent.status === 409 ? `stale ${sent.body.error?.rev}` : "refused");
  }
  const viaFunction = await freshDatabase();
  await viaFunction.exec("set role anon");
  const functionOutcomes = [];
  for (const c of cases) {
    const event = c.event as Tournament;
    try {
      const { rows } = await viaFunction.query<{ r: { status: string; rev: number } }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
        t.id,
        c.key,
        JSON.stringify(toPublic(event)),
        JSON.stringify(event),
        c.baseRev,
      ]);
      functionOutcomes.push(`${rows[0].r.status} ${rows[0].r.rev}`);
    } catch {
      functionOutcomes.push("refused");
    }
  }
  assert.deepEqual(routeOutcomes, functionOutcomes);
  assert.deepEqual(routeOutcomes, ["saved 1", "saved 2", "stale 2", "stale 2", "stale 2", "refused", "refused", "refused", "saved 3"]);
  await viaRoute.pg.close();
  await viaFunction.close();
});

test("with no database set up here, the route answers use-legacy and reaches nothing", async () => {
  const { put, pg } = await setup(() => null);
  const t = tournament();
  const sent = await put(t.id, { event: t, baseRev: 0 });
  assert.equal(sent.status, 503);
  assert.equal(errorOf(sent).code, "use-legacy");
  await pg.close();
});

test("a database that cannot be reached is 503 unavailable, with nothing reported as a bug", async () => {
  // Nothing listens on port 1.
  const { put, reports, pg } = await setup(() => postgresStore("postgres://runout_server@127.0.0.1:1/postgres"));
  const t = tournament();
  const sent = await put(t.id, { event: t, baseRev: 0 });
  assert.equal(sent.status, 503);
  assert.equal(errorOf(sent).code, "unavailable");
  assert.match(errorOf(sent).message, /Nothing was saved/);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, "unavailable");
  assert.match(reports[0].code, /^ECONNREFUSED$/);
  await pg.close();
});

test("a login the database or its pooler refuses is 503 unavailable, reported by its code", async () => {
  for (const code of ["28P01", "28000", "XX000"]) {
    const refusing = everyMethod(async () => {
      throw new StoreUnavailable(code);
    });
    const { put, reports, pg } = await setup(() => refusing);
    const t = tournament();
    const sent = await put(t.id, { event: t, baseRev: 0 });
    assert.equal(sent.status, 503, code);
    assert.equal(errorOf(sent).code, "unavailable");
    assert.deepEqual(reports, [{ requestId: errorOf(sent).requestId, route: "PUT /api/v1/events/:id", kind: "unavailable", code }]);
    await pg.close();
  }
});

test("a bug is a 500 with a generic message, and the report gives a fixed kind and the error's code only", async () => {
  const broken = everyMethod(async () => {
    throw Object.assign(new Error('new row violates check constraint, failing row contains ("Ann", 416-555-0101)'), { code: "23514" });
  });
  const { put, reports, pg } = await setup(() => broken);
  const t = tournament();
  const sent = await put(t.id, { event: t, baseRev: 0 });
  assert.equal(sent.status, 500);
  assert.equal(errorOf(sent).code, "internal");
  assert.ok(!JSON.stringify(sent.body).includes("416-555-0101"), "no stored data in the reply");
  assert.deepEqual(reports, [{ requestId: errorOf(sent).requestId, route: "PUT /api/v1/events/:id", kind: "internal", code: "23514" }]);
  assert.ok(!JSON.stringify(reports).includes("Ann"), "no stored data in the report");
  await pg.close();
});

test("unknown addresses and methods are 404, so a client knows to use the old path", async () => {
  const { put, pg } = await setup();
  const t = tournament();
  assert.equal((await put(t.id, null, { method: "DELETE" })).status, 404);
  assert.equal((await put(t.id, { event: t, baseRev: 0 }, { method: "POST" })).status, 404);
  assert.equal((await put(t.id, { event: t, baseRev: 0 }, { path: `/api/v1/events/${t.id}/rev` })).status, 404, "the revision is read, never written");
  assert.equal((await put(t.id, { event: t, baseRev: 0 }, { path: "/api/v1/nothing" })).status, 404);
  assert.equal((await put(t.id, { event: t, baseRev: 0 }, { path: `/api/v1/events/${t.id}/extra` })).status, 404);
  await pg.close();
});

test("every reply has a request id, is never cached, sends no CORS headers, and the log holds no key or body", async () => {
  const { put, logs, pg } = await setup();
  const t = tournament();
  const ok = await put(t.id, { event: t, baseRev: 0 });
  const bad = await put(t.id, { event: t, baseRev: 1 }, { key: OTHER_KEY });
  for (const sent of [ok, bad]) {
    assert.match(sent.headers.get("x-request-id") ?? "", /^req_[a-z0-9]{16}$/);
    assert.equal(sent.headers.get("cache-control"), "no-store");
    assert.equal(sent.headers.get("access-control-allow-origin"), null);
    assert.equal(sent.headers.get("set-cookie"), null);
  }
  assert.equal(errorOf(bad).requestId, bad.headers.get("x-request-id"));
  assert.deepEqual(
    logs.map(({ method, route, status, eventId }) => ({ method, route, status, eventId })),
    [
      { method: "PUT", route: "PUT /api/v1/events/:id", status: 200, eventId: t.id },
      { method: "PUT", route: "PUT /api/v1/events/:id", status: 403, eventId: t.id },
    ],
  );
  const text = JSON.stringify(logs);
  for (const secret of [KEY, OTHER_KEY, hash(KEY), "Ann", "Thursday"]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});
