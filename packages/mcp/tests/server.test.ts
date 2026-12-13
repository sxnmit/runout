// Drives the server the way an assistant does, through an MCP client, on a
// local Postgres (PGlite) built from the real migrations as the app's public role.

import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Tournament } from "@runout/domain/engine";
import type { PublicEvent } from "@runout/api";
// The api package's PGlite Db, so both packages test against the same thing.
import { localDb } from "../../api/tests/local-db.ts";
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
    assert.deepEqual(await value(call(client, "register_player", { id: ref.id, name, phone, fargoRating: 500 })), { status: "confirmed" });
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
  for (const secret of [live.event.seed, "555", key]) assert.ok(!text.includes(secret), `public copy leaks ${secret}`);
  await pg.close();
});

test("without the key, a caller can only read public data", async () => {
  const { client, pg } = await connect();
  const { event, key } = await value<Live & { key: string }>(call(client, "create_event", { name: "Friday 8-Ball" }));
  await value(call(client, "set_signup", { id: event.id, key, open: true, cap: null }));
  await value(call(client, "register_player", { id: event.id, name: "Ann", phone: "416-555-0101", email: "ann@example.com" }));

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
    ["set_signup", { open: false, cap: null }],
  ] as const) {
    await refused(call(client, name, { id: event.id, ...extra }), "not-allowed");
    await refused(call(client, name, { id: event.id, key: wrong, ...extra }), "not-allowed");
  }
  const after = await value<Live>(call(client, "load_event", { id: event.id, key }));
  assert.equal(after.event.status, "setup", "nothing a refused call asked for happened");
  assert.equal(after.event.players.length, 0);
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
  const open = ["read_public_event", "signup_info", "register_player", "create_event"];
  for (const tool of tools) {
    const required = (tool.inputSchema.required ?? []) as string[];
    assert.equal(required.includes("key"), !open.includes(tool.name), tool.name);
  }
  assert.equal(tools.length, 12);
  await pg.close();
});

test("the stdio server refuses the live project and secret keys", () => {
  const fail = (env: Record<string, string>) => {
    const config = configFromEnv(env);
    assert.ok("error" in config, JSON.stringify(env));
    return config.error;
  };
  assert.match(fail({}), /RUNOUT_SUPABASE_URL/);
  assert.match(fail({ RUNOUT_SUPABASE_URL: "not a url", RUNOUT_SUPABASE_ANON_KEY: "k" }), /not a URL/);
  assert.match(fail({ RUNOUT_SUPABASE_URL: "https://bjoxyyokiughtvhoiijn.supabase.co", RUNOUT_SUPABASE_ANON_KEY: "sb_publishable_x" }), /live/);
  assert.match(fail({ RUNOUT_SUPABASE_URL: "https://staging.supabase.co", RUNOUT_SUPABASE_ANON_KEY: "sb_secret_x" }), /never a secret key/);
  const serviceJwt = ["e30", Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url"), "sig"].join(".");
  assert.match(fail({ RUNOUT_SUPABASE_URL: "https://staging.supabase.co", RUNOUT_SUPABASE_ANON_KEY: serviceJwt }), /never a secret key/);

  const anonJwt = ["e30", Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url"), "sig"].join(".");
  assert.deepEqual(configFromEnv({ RUNOUT_SUPABASE_URL: "http://127.0.0.1:54321/", RUNOUT_SUPABASE_ANON_KEY: anonJwt }), {
    url: "http://127.0.0.1:54321",
    key: anonJwt,
  });
});
