// The server's routes (logic migration slices 1, 3B and 4) meeting the event
// lifecycle (0010_event_lifecycle.sql): a save under a deleted id, a sign-up
// for a cancelled event, and a director putting a withdrawn sign-up back on a
// cancelled event's list. Called through handle() against PGlite built from
// the real migrations, as runout_server, so the triggers run as they would
// behind the deployed server.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, cancelTournament, createTournament, toPublic, type Tournament } from "@runout/domain/engine";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handle, type Deps } from "../src/server/index.ts";
import { saveEventOnServer } from "../src/client.ts";
import type { ApiError } from "../src/contract.ts";

const KEY = "k".repeat(24);
type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

let n = 7;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
const tournament = (): Tournament => addPlayer(createTournament({ name: "Thursday 9-Ball", entryFee: 30, houseFee: 5 }, rng), { name: "Ann", rating: 600, paid: true }, rng);

async function setup() {
  const pg = await freshDatabase();
  const reports: unknown[] = [];
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: "test-only limits secret, 32 chars or more" }, report: (r) => reports.push(r) };
  const send = async (method: string, path: string, body?: unknown, key: string | null = KEY): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.9" };
    if (key) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: response.status, body: await response.json() };
  };
  const save = (t: Tournament, baseRev: number) => send("PUT", `/api/v1/events/${t.id}`, { event: t, baseRev });
  return { pg, send, save, reports };
}

/** Runs `sql` as the public role, the way the web app reaches the old functions. */
async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

test("a save under a deleted id answers 410 deleted, and the event does not come back", async () => {
  const { pg, save, reports } = await setup();
  const t = tournament();
  assert.equal((await save(t, 0)).status, 200);
  await asAnon(pg, () => pg.query("select public.delete_event($1, $2)", [t.id, KEY]));

  for (const baseRev of [1, 0]) {
    const sent = await save({ ...t, updatedAt: t.updatedAt + baseRev + 1 }, baseRev);
    assert.equal(sent.status, 410, JSON.stringify(sent.body));
    assert.equal(sent.body.error?.code, "deleted");
    assert.equal(sent.body.error?.message, "This event was deleted. It no longer exists.");
  }
  const { rows } = await pg.query("select 1 from public.tournaments where id = $1 union all select 1 from public.tournament_keys where id = $1", [t.id]);
  assert.equal(rows.length, 0);
  assert.deepEqual(reports, [], "a deleted event is an answer, not a server fault");
});

test("the browser's save call reads 410 deleted as deleted", async () => {
  const reply = new Response(JSON.stringify({ error: { code: "deleted", message: "x", requestId: "r", fields: [] } }), { status: 410 });
  const result = await saveEventOnServer({ id: "abcdef12", key: KEY, event: { id: "abcdef12" }, baseRev: 1, saveId: "s1" }, { fetch: async () => reply });
  assert.deepEqual(result, { status: "deleted" });
});

test("a sign-up through the server for a cancelled event is refused in plain words, and nobody is added", async () => {
  const { pg, send, save, reports } = await setup();
  const t = tournament();
  assert.equal((await save(t, 0)).status, 200);
  assert.equal((await send("PUT", `/api/v1/events/${t.id}/signup-settings`, { open: true, cap: null })).status, 200);
  const cancelled = cancelTournament(t, "Venue lost power", t.updatedAt + 1);
  assert.equal((await save(cancelled, 1)).status, 200);
  assert.ok((toPublic(cancelled) as { cancelled?: unknown }).cancelled, "the cancel is in the public copy the trigger reads");

  const player = { name: "Bea", phone: "416-555-0199", email: "bea@example.com", fargoId: "", fargoRating: null, skill: null };
  const sent = await send("POST", `/api/v1/events/${t.id}/signups`, player, null);
  assert.equal(sent.status, 422, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, "refused");
  assert.equal(sent.body.error?.message, "This event was cancelled.");
  const { rows } = await pg.query("select status from public.registrations where event_id = $1 and source = 'signup'", [t.id]);
  assert.deepEqual(rows, []);
  const people = await pg.query("select 1 from public.players where phone like '%0199'");
  assert.equal(people.rows.length, 0, "the person is not kept either");
  assert.deepEqual(reports, []);
});

test("a director can withdraw a sign-up while cancelled, but putting it back is refused in plain words", async () => {
  const { pg, send, save, reports } = await setup();
  const t = tournament();
  assert.equal((await save(t, 0)).status, 200);
  assert.equal((await send("PUT", `/api/v1/events/${t.id}/signup-settings`, { open: true, cap: null })).status, 200);
  const player = { name: "Cal", phone: "416-555-0177", email: "cal@example.com", fargoId: "", fargoRating: null, skill: null };
  assert.equal((await send("POST", `/api/v1/events/${t.id}/signups`, player, null)).status, 200);
  const { rows } = await pg.query<{ id: string }>("select id from public.registrations where event_id = $1 and source = 'signup'", [t.id]);
  const registration = rows[0].id;
  assert.equal((await save(cancelTournament(t, "", t.updatedAt + 1), 1)).status, 200);

  const out = await send("PATCH", `/api/v1/events/${t.id}/signups/${registration}`, { status: "withdrawn" });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const back = await send("PATCH", `/api/v1/events/${t.id}/signups/${registration}`, { status: "confirmed" });
  assert.equal(back.status, 422, JSON.stringify(back.body));
  assert.equal(back.body.error?.code, "refused");
  assert.equal(back.body.error?.message, "This event was cancelled.");
  const after = await pg.query<{ status: string }>("select status from public.registrations where id = $1", [registration]);
  assert.equal(after.rows[0].status, "withdrawn");
  assert.deepEqual(reports, []);
});
