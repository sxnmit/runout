// When and where a lives tournament is played (audit Dec 27, item 1): GET
// /api/v1/events/:id/hall through handle() against PGlite built from the real
// migrations, as runout_server; the sign-up summary's start time; and the shared
// client and shape check the web and the phone use (@runout/api/event-where).
// Privacy: anyone may ask, so the answer is the listed hall page's public fields
// and nothing else, every case without a hall answers the same, and a director's
// save can't publish a start time in another shape.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteStore } from "@runout/db/local";
import type { Store } from "@runout/db/server";
import { handle, type Deps } from "../src/server/index.ts";
import { EVENT_HALL_CACHE_CONTROL, type ApiError } from "../src/contract.ts";
import { eventHallFromServer, hallAddress, hallOfReply, hallPath, isEventHall } from "../src/event-where.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const OWNER = "0c000000-0000-4000-8000-0000000003a1";
const SHY = "0c000000-0000-4000-8000-0000000003c1";
const PAGE = "0c000000-0000-4000-8000-00000000a347";
const KEY = "k".repeat(24);

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

async function setup(opts: { store?: (pg: PGlite) => Store } = {}) {
  const pg = await freshDatabase();
  await pg.exec(
    membershipsSeedSql({
      users: [{ id: OWNER, name: "Olive Owner" }],
      venues: [{ id: SHY, name: "Shy back office", staff: [{ userId: OWNER, role: "owner" }] }],
      events: [
        { id: "evthere01", name: "Thursday 9-Ball", keyHash: "1".repeat(64) },
        { id: "evthere02", name: "Sunday 8-Ball", keyHash: "2".repeat(64) },
      ],
    }),
  );
  await pg.exec(`
    insert into public.venue_profiles (id, name, address_line, city, city_key, region, postal_code, phone, email, venue_id)
      values ('${PAGE}', 'Shy Lounge', '1 King St W', 'Toronto', 'toronto', 'ON', 'M5H 1A1', '416-555-0199', 'owner@shy.example', '${SHY}');
    insert into public.event_venues (event_id, venue_id, set_by) values ('evthere01', '${SHY}', '${OWNER}');
  `);
  const deps: Deps = { store: opts.store ? opts.store(pg) : pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => Date.parse("2027-01-07T20:00:00Z") };
  const send = async (method: string, path: string, headers: Record<string, string> = {}): Promise<Sent> => {
    const response = await handle(new Request(`http://localhost${path}`, { method, headers: { "x-real-ip": "203.0.113.7", ...headers } }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  return { pg, send, deps };
}

test("anyone may ask where an event is: the listed hall page's id, name and street address, cached at the edge", async () => {
  const { pg, send } = await setup();
  const got = await send("GET", "/api/v1/events/evthere01/hall");
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.data, { hall: { id: PAGE, name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON" } });
  assert.equal(got.headers.get("cache-control"), EVENT_HALL_CACHE_CONTROL);
  // A sign-in header changes nothing (the edge answers everyone the same).
  const signedIn = await send("GET", "/api/v1/events/evthere01/hall", { authorization: "Bearer someone" });
  assert.deepEqual(signedIn.body.data, got.body.data);
  // Nothing private: no phone, email, postal code, venue account or who put it there.
  const text = JSON.stringify(got.body);
  for (const secret of ["416-555-0199", "owner@shy.example", "M5H", "back office", SHY, OWNER]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

test("no hall, a hidden hall page and no such event answer the same null, so nothing is learned", async () => {
  const { pg, send } = await setup();
  const none = await send("GET", "/api/v1/events/evthere02/hall");
  const missing = await send("GET", "/api/v1/events/nosuchone/hall");
  await pg.exec(`update public.venue_profiles set hidden = true where id = '${PAGE}'`);
  const hidden = await send("GET", "/api/v1/events/evthere01/hall");
  for (const sent of [none, missing, hidden]) {
    assert.equal(sent.status, 200);
    assert.deepEqual(sent.body.data, { hall: null });
    assert.equal(sent.headers.get("cache-control"), EVENT_HALL_CACHE_CONTROL);
  }
  await pg.close();
});

test("a query string is refused before any read; other methods, a bad id and a store without the read behave", async () => {
  let reads = 0;
  const { pg, send } = await setup({
    store: (db) => {
      const inner = pgliteStore(db);
      return { ...inner, readEventHall: (id: string) => (reads++, inner.readEventHall!(id)) };
    },
  });
  const q = await send("GET", "/api/v1/events/evthere01/hall?x=1");
  assert.equal(q.status, 400);
  assert.equal(q.body.error?.code, "invalid");
  assert.equal(q.headers.get("cache-control"), "no-store", "refusals are never cached");
  assert.equal(reads, 0);
  assert.equal((await send("POST", "/api/v1/events/evthere01/hall")).status, 404);
  assert.equal((await send("GET", "/api/v1/events/BAD%20ID/hall")).status, 400);
  assert.equal(reads, 0);
  // A store with no read (an older test double, or a database before 0247): null, never an error.
  const old = await setup({ store: (db) => ({ ...pgliteStore(db), readEventHall: undefined }) });
  assert.deepEqual((await old.send("GET", "/api/v1/events/evthere01/hall")).body.data, { hall: null });
  await old.pg.close();
  await pg.close();
});

test("the sign-up summary carries a good start time, none when unset, and never one in another shape", async () => {
  const { pg, send } = await setup();
  await pg.exec(`
    insert into public.signup_settings (event_id, open, cap) values ('evthere01', true, 8), ('evthere02', true, null);
    update public.tournaments set state = state || '{"startTime": "19:30"}'::jsonb where id = 'evthere01';
    update public.tournaments set state = state || '{"startTime": "7:30 PM"}'::jsonb where id = 'evthere02';
  `);
  const timed = (await send("GET", "/api/v1/events/evthere01/signup")).body.data as Record<string, unknown>;
  assert.equal(timed.startTime, "19:30");
  const odd = (await send("GET", "/api/v1/events/evthere02/signup")).body.data as Record<string, unknown>;
  assert.equal("startTime" in odd, false, "a stored time the domain can't read is left out");
  await pg.exec(`update public.tournaments set state = state - 'startTime' where id = 'evthere01'`);
  assert.equal("startTime" in ((await send("GET", "/api/v1/events/evthere01/signup")).body.data as object), false);
  await pg.close();
});

test("a director's save with a start time in another shape is refused, naming the field; a good one reaches the summary", async () => {
  const { pg, deps } = await setup();
  const t = {
    v: 3, seed: "seed-for-a-test-0001", id: "evtsave01", name: "Friday 9-Ball", date: "2027-01-08", startTime: "7:30 PM",
    entryFee: 30, houseFee: 5, firstPct: 70, tables: 2, status: "setup", round: 0, players: [], matches: [], draws: [], outSeq: 0, updatedAt: 1,
  };
  const put = (event: object, baseRev: number) =>
    handle(
      new Request("http://localhost/api/v1/events/evtsave01", {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, "x-real-ip": "203.0.113.7" },
        body: JSON.stringify({ event, baseRev }),
      }),
      deps,
    );
  const bad = await put(t, 0);
  assert.equal(bad.status, 400);
  const err = (await bad.json()).error as ApiError;
  assert.equal(err.code, "invalid");
  assert.deepEqual(err.fields.map((f) => f.path), ["event.startTime"]);
  assert.equal((await pg.query("select 1 from public.tournaments where id = 'evtsave01'")).rows.length, 0, "nothing was saved");
  const good = await put({ ...t, startTime: "19:30" }, 0);
  assert.equal(good.status, 200, await good.clone().text());
  const { rows } = await pg.query<{ start: string | null }>("select state ->> 'startTime' as start from public.tournaments where id = 'evtsave01'");
  assert.equal(rows[0].start, "19:30", "the public copy holds it");
  await pg.close();
});

test("the shared client reads the reply field by field and never throws", async () => {
  const hall = { id: PAGE, name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON" };
  const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const seen: string[] = [];
  const recording = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push(`${init?.method} ${String(url)} ${JSON.stringify(init?.headers ?? {})}`);
    return new Response(JSON.stringify({ data: { hall } }), { status: 200 });
  }) as typeof fetch;
  assert.deepEqual(await eventHallFromServer("evthere01", { fetch: recording, origin: "https://runout.example" }), { status: "hall", hall });
  assert.deepEqual(seen, ["GET https://runout.example/api/v1/events/evthere01/hall {}"], "no query string, no sign-in, no cache headers");
  assert.deepEqual(await eventHallFromServer("e", { fetch: reply(200, { data: { hall: null } }) as typeof fetch }), { status: "hall", hall: null });
  for (const [status, body] of [
    [503, { error: { code: "use-legacy" } }],
    [200, { data: { hall: { ...hall, id: "not-a-uuid" } } }],
    [200, { data: { hall: { ...hall, name: "" } } }],
    [200, { data: {} }],
    [200, "nonsense"],
  ] as [number, unknown][]) {
    assert.deepEqual(await eventHallFromServer("e", { fetch: reply(status, body) as typeof fetch }), { status: "none" }, JSON.stringify(body));
  }
  const offline = (async () => {
    throw new TypeError("offline");
  }) as typeof fetch;
  assert.deepEqual(await eventHallFromServer("e", { fetch: offline }), { status: "none" });
  // Extra fields a later server might add are not passed on.
  const read = hallOfReply({ data: { hall: { ...hall, phone: "416-555-0199" } } });
  assert.deepEqual(read, { status: "hall", hall });
  assert.equal(isEventHall(hall), true);
  assert.equal(hallAddress(hall), "1 King St W, Toronto, ON");
  assert.equal(hallAddress({ addressLine: "1 King St W", city: " ", region: "" }), "1 King St W");
  assert.equal(hallPath(hall), `/venues/${PAGE}`);
});
