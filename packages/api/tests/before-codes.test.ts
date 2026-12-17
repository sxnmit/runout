// The sign-up routes on a database that has not had this branch's scripts
// yet: 0011_signup_codes.sql (private codes, withdrawn_by and withdrawn_at)
// and 0018_server_signup_codes.sql (the route's code). Staging stood there on
// Dec 17 while the code that reads them was on a preview: the sign-up and the
// director's list must keep working, with no private code and no cancels, as
// they did before this branch. Only the self-cancel is missing until the
// scripts run. PGlite here; the same on a real Postgres 16 is in
// signup-races.test.ts (postgres.js fails a whole transaction on any failed
// statement, which PGlite does not).

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, migrationScript, pgliteStore } from "@runout/db/local";
import type { SignupInput } from "@runout/domain/signup";
import { handle, type Deps, type ErrorReport } from "../src/server/index.ts";
import type { ApiError, SignupAdminReply } from "../src/contract.ts";
import { cancelSignup, mySignup, registerPlayer, type Result } from "../src/index.ts";
import { asDb } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const DIRECTOR = "203.0.113.7";

type Sent = { status: number; body: { data?: unknown; error?: ApiError } };

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });

async function setup(without: string[]) {
  const pg = await freshDatabase("", migrationScript(without));
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, report: (r) => reports.push(r) };
  const send = async (method: string, path: string, { key = null as string | null, body = undefined as unknown, from = DIRECTOR } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": from };
    if (key) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: response.status, body: await response.json() };
  };
  let caller = 0;
  const join = (id: string, p: SignupInput) => send("POST", `/api/v1/events/${id}/signups`, { body: p, from: `198.51.100.${++caller}` });
  const list = (id: string) => send("GET", `/api/v1/events/${id}/signups`, { key: KEY });
  const status = (id: string, registrationId: string, s: string) => send("PATCH", `/api/v1/events/${id}/signups/${registrationId}`, { key: KEY, body: { status: s } });
  return { pg, reports, join, list, status };
}

/** An event saved by its director with sign-ups open, the old way (as the public role). */
async function signupEvent(pg: PGlite, id: string, cap: number | null) {
  await pg.exec("set role anon");
  try {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1 };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify(pub), JSON.stringify(pub)]);
    await pg.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, true, cap]);
  } finally {
    await pg.exec("reset role");
  }
}

const hasFunction = async (pg: PGlite, signature: string) =>
  (await pg.query<{ ok: boolean }>("select to_regprocedure($1) is not null as ok", [signature])).rows[0].ok;

test("without 0011 and 0018: the route signs up with no code, and the director's list loads with no cancels", async () => {
  const { pg, reports, join, list, status } = await setup(["0011", "0018"]);
  assert.equal(await hasFunction(pg, "public.sign_up(text, jsonb)"), false, "0011 left out");
  assert.equal(await hasFunction(pg, "public.server_signup_code(uuid)"), false, "0018 left out");
  await signupEvent(pg, "pre00001", 1);

  const ann = await join("pre00001", player("Ann", "416-555-0101"));
  assert.equal(ann.status, 200, JSON.stringify(ann.body));
  assert.deepEqual(ann.body, { data: { status: "confirmed" } }, "no code without the scripts");
  const ben = await join("pre00001", player("Ben", "416-555-0102"));
  assert.deepEqual(ben.body, { data: { status: "waitlisted" } });
  // The same phone again: "listed", and no word of private links, since none was given here.
  assert.deepEqual((await join("pre00001", player("Ann", "416-555-0101"))).body, { data: { status: "listed" } });

  const first = await list("pre00001");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const reply = first.body.data as SignupAdminReply;
  assert.deepEqual(reply.registrations.map((r) => [r.name, r.status, r.cancelledAt]), [["Ann", "confirmed", null], ["Ben", "waitlisted", null]]);

  // The director's Remove still works and moves the line up; a removal is never shown as a player's cancel.
  const annId = reply.registrations[0].id;
  assert.equal((await status("pre00001", annId, "withdrawn")).status, 200);
  const after = (await list("pre00001")).body.data as SignupAdminReply;
  assert.deepEqual(after.registrations.map((r) => [r.name, r.status, r.cancelledAt]), [["Ann", "withdrawn", null], ["Ben", "confirmed", null]]);
  assert.deepEqual(reports, [], "nothing went to the error reports");
  await pg.close();
});

test("without 0011: the old self-cancel calls say the database is not set up, and the old sign-up still works", async () => {
  const { pg, join } = await setup(["0011", "0018"]);
  await signupEvent(pg, "pre00002", null);
  assert.equal((await join("pre00002", player("Ann", "416-555-0101"))).status, 200);
  await pg.exec("set role anon");
  const db = asDb(pg);
  const code = "0".repeat(32);
  for (const r of [await mySignup(db, { id: "pre00002", code }), await cancelSignup(db, { id: "pre00002", code })] as Result<unknown>[]) {
    assert.equal(r.ok ? "ok" : r.reason, "not-set-up", JSON.stringify(r));
  }
  // The app's fallback from sign_up to register_player.
  assert.deepEqual(await registerPlayer(db, { id: "pre00002", player: player("Ben", "416-555-0102") }), { ok: true, value: { status: "confirmed" } });
  // The same phone again: "listed" with no word of private links, so the page sends the player to the host.
  assert.deepEqual(await registerPlayer(db, { id: "pre00002", player: player("Ben", "+1 416 555 0102") }), { ok: true, value: { status: "listed" } });
  await pg.exec("reset role");
  await pg.close();
});

test("with 0011 but without 0018: the route signs up with no code, and the list shows a player's cancel", async () => {
  const { pg, join, list } = await setup(["0018"]);
  await signupEvent(pg, "pre00003", 1);
  assert.deepEqual((await join("pre00003", player("Ann", "416-555-0101"))).body, { data: { status: "confirmed" } });
  // Ben signs up the old way (sign_up, 0011), which gives a code, and cancels with it.
  await pg.exec("set role anon");
  const db = asDb(pg);
  const ben = await registerPlayer(db, { id: "pre00003", player: player("Ben", "416-555-0102") });
  const benCode = ben.ok && ben.value.status === "waitlisted" && "code" in ben.value ? ben.value.code : null;
  assert.ok(benCode, JSON.stringify(ben));
  const cancelled = await cancelSignup(db, { id: "pre00003", code: benCode });
  assert.ok(cancelled.ok, JSON.stringify(cancelled));
  // sign_up gives codes, so its "listed" says so; the route gives none without 0018, so its "listed" doesn't.
  assert.deepEqual(await registerPlayer(db, { id: "pre00003", player: player("Ann", "+1 416 555 0101") }), { ok: true, value: { status: "listed", privateLinks: true } });
  await pg.exec("reset role");
  assert.deepEqual((await join("pre00003", player("Ann", "416 555 0101"))).body, { data: { status: "listed" } });
  const reply = (await list("pre00003")).body.data as SignupAdminReply;
  assert.deepEqual(reply.registrations.map((r) => [r.name, r.status, typeof r.cancelledAt]), [["Ann", "confirmed", "object"], ["Ben", "withdrawn", "number"]]);
  await pg.close();
});

test("once 0018 runs, the same server instance starts giving codes without a restart", async () => {
  const { pg, join } = await setup(["0011", "0018"]);
  await signupEvent(pg, "pre00004", null);
  assert.deepEqual((await join("pre00004", player("Ann", "416-555-0101"))).body, { data: { status: "confirmed" } });
  // The scripts run while this server instance (and its store) stays up.
  await pg.exec(migrationScript());
  const ben = await join("pre00004", player("Ben", "416-555-0102"));
  assert.match(String((ben.body.data as { code?: string }).code), /^[0-9a-f]{32}$/);
  // And a phone already on the list is now told that sign-ups here get private links.
  assert.deepEqual((await join("pre00004", player("Ann", "+1 416 555 0101"))).body, { data: { status: "listed", privateLinks: true } });
  await pg.close();
});
