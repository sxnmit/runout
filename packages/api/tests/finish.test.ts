// A finished tournament takes no sign-ups (#197, acceptance criterion 6), by
// both paths: register_player as the public role (0002), and the server's
// sign-up route as runout_server (slice 3B). Both refuse any event that is no
// longer in setup, and a finish makes it "done". The route says the event is
// over; register_player still says "already started" (its words change only
// with a migration), and the join page then shows the finished notice.
// PGlite built from the real migrations.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, finishWith, start, toPublic, type Tournament } from "@runout/domain/engine";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handle, type Deps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const KEY = "k".repeat(24);
type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

let n = 3;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

async function setup() {
  const pg = await freshDatabase();
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: "test-only limits secret, 32 chars or more" } };
  const send = async (method: string, path: string, body?: unknown, key: string | null = KEY): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": "203.0.113.20" };
    if (key) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: response.status, body: await response.json() };
  };
  const save = (t: Tournament, baseRev: number) => send("PUT", `/api/v1/events/${t.id}`, { event: t, baseRev });

  // Sign-ups opened while in setup, then the tournament played and finished with a named winner.
  let t = createTournament({ name: "Thursday 9-Ball", entryFee: 30, houseFee: 5 }, rng);
  for (const name of ["Ann", "Bo", "Cy", "Di"]) t = addPlayer(t, { name, lives: 2, paid: true }, rng);
  assert.equal((await save(t, 0)).status, 200);
  assert.equal((await send("PUT", `/api/v1/events/${t.id}/signup-settings`, { open: true, cap: null })).status, 200);
  const running = start(t, rng);
  assert.equal((await save(running, 1)).status, 200);
  const finished = finishWith(running, running.players[0].id, running.players[1].id, "", running.updatedAt + 1);
  assert.equal((await save(finished, 2)).status, 200);
  const { rows } = await pg.query<{ state: { status: string; finished?: { winner: string } } }>("select state from public.tournaments where id = $1", [t.id]);
  assert.equal(rows[0].state.status, "done");
  assert.equal(rows[0].state.finished?.winner, running.players[0].id, "the result is in the public copy");
  assert.deepEqual((toPublic(finished) as { finished?: unknown }).finished, rows[0].state.finished);
  return { pg, send, id: t.id };
}

const signups = async (pg: PGlite, id: string) =>
  (await pg.query("select 1 from public.registrations where event_id = $1 and source = 'signup'", [id])).rows.length;

test("register_player refuses a sign-up for a finished tournament in plain words", async () => {
  const { pg, id } = await setup();
  await pg.exec("set role anon");
  try {
    await assert.rejects(pg.query("select public.register_player($1, 'Eve', '416-555-0150', 'eve@example.com')", [id]), /this tournament has already started/);
  } finally {
    await pg.exec("reset role");
  }
  assert.equal(await signups(pg, id), 0);
});

test("the server's sign-up route refuses a finished tournament, saying it is over", async () => {
  const { pg, send, id } = await setup();
  const player = { name: "Eve", phone: "416-555-0150", email: "eve@example.com", fargoId: "", fargoRating: null, skill: null };
  const sent = await send("POST", `/api/v1/events/${id}/signups`, player, null);
  assert.equal(sent.status, 422, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, "refused");
  assert.equal(sent.body.error?.message, "This event is over.");
  assert.equal(await signups(pg, id), 0);
});
