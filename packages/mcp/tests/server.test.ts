// Drives the server the way an assistant does, through an MCP client, on a
// local Postgres (PGlite) built from the real migrations as the app's public role.

import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Tournament } from "@runout/domain/engine";
import type { PublicEvent, SignupAdmin } from "@runout/api";
// The api package's PGlite Db, so both packages test against the same thing.
import { localDb } from "@runout/api/testing";
import { createServer } from "../src/server.ts";
import { configFromEnv } from "../src/supabase.ts";

async function connect() {
  const { db, pg } = await localDb();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(db).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return { client, pg };
}

type Answer = { isError: boolean; body: unknown };

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Answer> {
  const res = await client.callTool({ name, arguments: args });
  const [first] = res.content as { type: string; text: string }[];
  return { isError: res.isError === true, body: JSON.parse(first.text) };
}

async function value<T>(answer: Promise<Answer>): Promise<T> {
  const { isError, body } = await answer;
  assert.equal(isError, false, JSON.stringify(body));
  return body as T;
}

async function refused(answer: Promise<Answer>, reason: string) {
  const { isError, body } = await answer;
  assert.equal(isError, true, "expected a refusal");
  assert.equal((body as { reason: string }).reason, reason, JSON.stringify(body));
}

type Live = { event: Tournament; rev: number };

test("an assistant runs a whole night through the tools", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", { name: "Thursday 9-Ball", entryFee: 20, tables: 1 }));
  const ref = { id: event.id, key };

  await value(call(client, "set_signup", { ...ref, open: true, cap: 2 }));
  for (const [name, phone] of [
    ["Ann", "416-555-0101"],
    ["Ben", "416-555-0102"],
  ]) {
    const reply = await value<{ status: string; code: string }>(call(client, "register_player", { id: ref.id, name, phone, fargoRating: 500 }));
    assert.equal(reply.status, "confirmed");
    assert.match(reply.code, /^[0-9a-f]{32}$/);
  }
  await value(call(client, "add_registrations", ref));
  await value(call(client, "add_player", { ...ref, name: "Cat", lives: 1 }));

  let live = await value<Live>(call(client, "start_event", ref));
  // Whoever is listed first in each match on a table wins it, until one player is left.
  for (let i = 0; live.event.status === "running"; i++) {
    assert.ok(i < 50, "the tournament ends");
    const m = live.event.matches.find((x) => x.round === live.event.round && !x.winner && x.table != null);
    assert.ok(m, "a match is on a table");
    live = await value<Live>(call(client, "report_result", { ...ref, matchId: m.id, winnerId: m.a }));
  }
  assert.equal(live.event.players.filter((p) => p.lives > 0).length, 1);

  const shown = await value<{ event: PublicEvent }>(call(client, "read_public_event", { id: ref.id }));
  const text = JSON.stringify(shown);
  // The players' phones, in the forms they were typed and stored. Not a bare "555": random ids and
  // millisecond timestamps in the public copy contain it by chance, which failed this test now and then.
  const phones = ["416-555-0101", "416-555-0102", "4165550101", "4165550102", "5550101", "5550102"];
  for (const secret of [live.event.seed, key, ...phones]) assert.ok(!text.includes(secret), `public copy leaks ${secret}`);
  await pg.close();
});

test("without the key, a caller can only read public data", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", { name: "Friday 8-Ball", tables: 1 }));
  const ref = { id: event.id, key };
  await value(call(client, "set_signup", { ...ref, open: true, cap: null }));
  await value(call(client, "register_player", { id: event.id, name: "Ann", phone: "416-555-0101", email: "ann@example.com" }));
  await value(call(client, "register_player", { id: event.id, name: "Ben", phone: "416-555-0102" }));
  await value(call(client, "add_registrations", ref));
  const started = await value<Live>(call(client, "start_event", ref));

  // Real ids, so a refusal can only come from the key check, not from a bad id.
  const match = started.event.matches.find((m) => !m.winner && m.table != null && m.a && m.b);
  assert.ok(match, "a match is on a table");
  const { registrations } = await value<SignupAdmin>(call(client, "load_registrations", ref));
  const ann = registrations.find((r) => r.name === "Ann");
  assert.ok(ann, "Ann's sign-up is listed");

  // Public reads need no key and show no phone or email.
  const info = await value(call(client, "signup_info", { id: event.id }));
  assert.doesNotMatch(JSON.stringify(info), /555|example\.com/);
  await value(call(client, "read_public_event", { id: event.id }));

  const wrong = "x".repeat(36);
  for (const [name, extra] of [
    ["load_event", {}],
    ["load_registrations", {}],
    ["add_player", { name: "Eve", lives: 2 }],
    ["add_registrations", {}],
    ["start_event", {}],
    ["set_signup", { open: false, cap: 8 }],
    ["report_result", { matchId: match.id, winnerId: match.a }],
    ["set_registration_status", { registrationId: ann.id, status: "withdrawn" }],
    ["cancel_event", { reason: "Hijacked" }],
    ["reopen_event", {}],
    ["end_event_early", {}],
    ["delete_event", {}],
  ] as const) {
    await refused(call(client, name, { id: event.id, ...extra }), "not-allowed");
    await refused(call(client, name, { id: event.id, key: wrong, ...extra }), "not-allowed");
  }

  // Nothing a refused call asked for happened.
  const after = await value<Live>(call(client, "load_event", ref));
  assert.equal(after.rev, started.rev);
  assert.equal(after.event.players.length, started.event.players.length);
  assert.equal(after.event.matches.find((m) => m.id === match.id)?.winner ?? null, null, "the match still has no winner");
  const signups = await value<SignupAdmin>(call(client, "load_registrations", ref));
  assert.equal(signups.registrations.find((r) => r.id === ann.id)?.status, ann.status, "the sign-up's status is unchanged");
  assert.deepEqual([signups.open, signups.cap], [true, null], "sign-ups are still open with no limit");

  // The same calls with the key go through, so the refusals above were the key check.
  const reported = await value<Live>(call(client, "report_result", { ...ref, matchId: match.id, winnerId: match.a }));
  assert.equal(reported.event.matches.find((m) => m.id === match.id)?.winner, match.a);
  await value(call(client, "set_registration_status", { ...ref, registrationId: ann.id, status: "withdrawn" }));
  const withdrawn = await value<SignupAdmin>(call(client, "load_registrations", ref));
  assert.equal(withdrawn.registrations.find((r) => r.id === ann.id)?.status, "withdrawn");
  await pg.close();
});

test("a director cancels, reopens, ends early and deletes through the tools", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", { name: "Sunday 8-Ball", tables: 1 }));
  const ref = { id: event.id, key };
  for (const name of ["Ann", "Ben", "Cy"]) await value(call(client, "add_player", { ...ref, name, lives: 2 }));

  const cancelled = await value<Live>(call(client, "cancel_event", { ...ref, reason: "Snow" }));
  assert.equal(cancelled.event.cancelled?.reason, "Snow");
  await refused(call(client, "start_event", ref), "refused");
  await value(call(client, "reopen_event", ref));
  await value(call(client, "start_event", ref));
  const ended = await value<Live>(call(client, "end_event_early", { ...ref, reason: "Closing" }));
  assert.equal(ended.event.status, "done");

  assert.deepEqual(await value(call(client, "delete_event", ref)), { deleted: true });
  await refused(call(client, "read_public_event", { id: event.id }), "deleted");
  await refused(call(client, "load_event", ref), "deleted");
  await refused(call(client, "cancel_event", ref), "deleted");
  await pg.close();
});

test("a player who holds their sign-up's code can see and cancel it, and nobody else's", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", { name: "Friday 8-Ball", tables: 1 }));
  await value(call(client, "set_signup", { id: event.id, key, open: true, cap: 1 }));
  const ann = await value<{ code: string }>(call(client, "register_player", { id: event.id, name: "Ann", phone: "416-555-0101" }));
  await value(call(client, "register_player", { id: event.id, name: "Ben", phone: "416-555-0102" }));

  assert.deepEqual(await value(call(client, "my_signup", { id: event.id, code: ann.code })), { name: "Ann", status: "confirmed", withdrawnBy: null });
  await refused(call(client, "cancel_signup", { id: event.id, code: "0".repeat(32) }), "not-found");
  await refused(call(client, "cancel_signup", { id: event.id, key }), "not-found");
  assert.deepEqual(await value(call(client, "cancel_signup", { id: event.id, code: ann.code })), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  assert.deepEqual(await value(call(client, "signup_info", { id: event.id })), {
    open: true,
    cap: 1,
    name: "Friday 8-Ball",
    date: event.date,
    entryFee: event.entryFee,
    started: false,
    confirmed: ["Ben"],
    waitlisted: 0,
  });
  await pg.close();
});

test("refusals come back as tool errors with the action's reason and plain words", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", {}));
  const ref = { id: event.id, key };

  await refused(call(client, "create_event", { entryFee: 12.5 }), "invalid");
  await refused(call(client, "add_player", { ...ref, name: "" }), "invalid");
  await refused(call(client, "read_public_event", { id: "nosuchevent" }), "not-found");
  await refused(call(client, "register_player", { id: event.id, name: "Ann", phone: "416-555-0101" }), "refused");
  // A rule's refusal reads as a sentence.
  const { body } = await call(client, "start_event", ref);
  assert.match((body as { error: string }).error, /^[A-Z].*\.$/);
  await refused(call(client, "no_such_tool"), "invalid");
  await pg.close();
});

test("lists one tool per action, and every tool that changes or reads private data asks for the key", async () => {
  const { client, pg } = await connect();
  const { tools } = await client.listTools();
  // my_signup and cancel_signup need the sign-up's private code instead.
  const open = ["read_public_event", "signup_info", "register_player", "my_signup", "cancel_signup", "create_event"];
  for (const tool of tools) {
    const required = (tool.inputSchema.required ?? []) as string[];
    assert.equal(required.includes("key"), !open.includes(tool.name), tool.name);
  }
  assert.equal(tools.length, 18);
  // Only steps that cannot be taken back from here are marked destructive, so an assistant asks before them.
  assert.deepEqual(tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name), ["cancel_signup", "end_event_early", "delete_event"]);
  await pg.close();
});

const jwt = (claims: Record<string, unknown>) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const STAGING = "https://wqctskqgnrhqljthjxus.supabase.co";

function configError(env: Record<string, string>): string {
  const config = configFromEnv(env);
  assert.ok("error" in config, JSON.stringify(env));
  return config.error;
}

test("the stdio server runs only against staging or a local Supabase", () => {
  assert.match(configError({}), /RUNOUT_SUPABASE_URL/);
  assert.match(configError({ RUNOUT_SUPABASE_URL: "not a url", RUNOUT_SUPABASE_ANON_KEY: "sb_publishable_x" }), /not a URL/);
  for (const url of [
    "https://bjoxyyokiughtvhoiijn.supabase.co",
    "https://someotherproject.supabase.co",
    "https://wqctskqgnrhqljthjxus.supabase.co.example.com",
    "https://evil.example.com/wqctskqgnrhqljthjxus.supabase.co",
    "http://wqctskqgnrhqljthjxus.supabase.co",
    "ftp://localhost",
  ]) {
    assert.match(configError({ RUNOUT_SUPABASE_URL: url, RUNOUT_SUPABASE_ANON_KEY: "sb_publishable_x" }), /only against the staging project/, url);
  }
  for (const url of [STAGING, `${STAGING}/`, "http://localhost:54321", "http://127.0.0.1:54321/"]) {
    assert.deepEqual(configFromEnv({ RUNOUT_SUPABASE_URL: url, RUNOUT_SUPABASE_ANON_KEY: "sb_publishable_x" }), {
      url: url.replace(/\/+$/, ""),
      key: "sb_publishable_x",
    });
  }
});

test("the stdio server takes only a publishable or anon key, and never the live project's", () => {
  const withKey = (key: string) => ({ RUNOUT_SUPABASE_URL: STAGING, RUNOUT_SUPABASE_ANON_KEY: key });
  for (const key of ["sb_secret_x", "some-random-key", "a.b", "e30.bm90IGpzb24.sig"]) {
    assert.match(configError(withKey(key)), /publishable key/, key);
  }
  for (const claims of [{ role: "service_role" }, { role: "authenticated" }, {}, { role: "ANON" }]) {
    assert.match(configError(withKey(jwt(claims))), /never a secret or service key/, JSON.stringify(claims));
  }
  // The live project's anon key is refused even against an allowed URL.
  assert.match(configError(withKey(jwt({ ref: "bjoxyyokiughtvhoiijn", role: "anon" }))), /live Runout project/);
  assert.match(configError(withKey(jwt({ ref: "bjoxyyokiughtvhoiijn", role: "service_role" }))), /live Runout project/);

  const anon = jwt({ ref: "wqctskqgnrhqljthjxus", role: "anon" });
  assert.deepEqual(configFromEnv(withKey(anon)), { url: STAGING, key: anon });
  assert.deepEqual(configFromEnv({ RUNOUT_SUPABASE_URL: "http://127.0.0.1:54321/", RUNOUT_SUPABASE_ANON_KEY: jwt({ role: "anon" }) }), {
    url: "http://127.0.0.1:54321",
    key: jwt({ role: "anon" }),
  });
});
