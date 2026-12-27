// A venue account's only owner and their account delete, through the routes
// (decision 0053, migration 0246): GET /api/v1/account/deletion says what the
// delete waits on, DELETE /api/v1/account refuses clearly (422 refused,
// naming the venues) before any membership is ended, and DELETE
// /api/v1/venues/:venueId lets an owner delete a venue account that keeps
// nothing. handleAccount() and handleVenue() over one PGlite built from the
// real migrations, with tokens signed the way Supabase signs them.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import type { Store } from "@runout/db/server";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { NOT_STAFF } from "@runout/domain/venue-access";
import { VENUE_DELETE_WORDS, lastOwnerDeleteMessage } from "@runout/domain/venue-close";
import { handleAccount, handleVenue } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const RACK = "11111111-0000-4000-8000-000000000001";
const POCKET = "11111111-0000-4000-8000-000000000002";
const NOWHERE = "11111111-0000-4000-8000-0000000000ff";
const START = Date.parse("2026-12-27T20:00:30Z");

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

type Sent = { status: number; data: unknown; error?: ApiError };

/** Ann owns The Rack alone (Bob is its manager) and Pocket Lounge with Cal. */
async function setup(wrap: (store: Store) => Store = (s) => s) {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  await pg.exec(`
    insert into venue.venues (id, name, timezone) values ('${RACK}', 'The Rack', 'America/Toronto'), ('${POCKET}', 'Pocket Lounge', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values
      ('${RACK}', '${ANN}', 'owner'), ('${RACK}', '${BOB}', 'manager'),
      ('${POCKET}', '${ANN}', 'owner'), ('${POCKET}', '${CAL}', 'owner');
  `);
  const ended: string[] = [];
  const store = wrap(pgliteStore(pg));
  const base = { store, limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null }, now: () => START };
  const accountDeps = { ...base, beforeDelete: async (userId: string) => void ended.push(userId) };
  const send = async (handler: "account" | "venue", user: string | null, method: string, path: string, body?: unknown): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user, START)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const request = new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const response = handler === "account" ? await handleAccount(request, accountDeps) : await handleVenue(request, base);
    const json = (await response.json()) as { data?: unknown; error?: ApiError };
    return { status: response.status, data: json.data, error: json.error };
  };
  const make = async (user: string, name: string) => {
    const r = await send("account", user, "POST", "/api/v1/account", {
      displayName: name,
      consents: { terms: true, privacy: true },
      versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy },
    });
    assert.equal(r.status, 200, JSON.stringify(r.error));
  };
  for (const [user, name] of [[ANN, "Ann"], [BOB, "Bob"], [CAL, "Cal"]]) await make(user, name);
  const count = async (sql: string, params: unknown[] = []) => (await pg.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params)).rows[0].n;
  return { pg: pg as PGlite, send, ended, count };
}

const DELETE_ME = { confirm: "delete my account" };

test("deletion check: signed in only; lists only the caller's own sole-owned venues", async () => {
  const t = await setup();
  assert.equal((await t.send("account", null, "GET", "/api/v1/account/deletion")).status, 401);
  assert.equal((await t.send("account", ANN, "POST", "/api/v1/account/deletion")).status, 404, "read only");
  const ann = await t.send("account", ANN, "GET", "/api/v1/account/deletion");
  assert.deepEqual(ann.data, { halls: [{ venueId: RACK, name: "The Rack", removable: true }] });
  // Nobody else learns anything about Ann's venues.
  for (const other of [BOB, CAL]) {
    const r = await t.send("account", other, "GET", "/api/v1/account/deletion");
    assert.deepEqual(r.data, { halls: [] }, other);
    assert.equal(JSON.stringify(r).includes("Rack"), false);
  }
  await t.pg.close();
});

test("the only owner's delete: 422 naming the venue, no membership ended, nothing changed", async () => {
  const t = await setup();
  const r = await t.send("account", ANN, "DELETE", "/api/v1/account", DELETE_ME);
  assert.equal(r.status, 422);
  assert.equal(r.error?.code, "refused");
  assert.equal(r.error?.message, lastOwnerDeleteMessage(["The Rack"]));
  assert.match(r.error?.message ?? "", /The Rack's only owner\. Make someone else an owner, or delete the venue account/);
  assert.deepEqual(t.ended, [], "beforeDelete (Stripe cancels) never ran");
  assert.equal(await t.count("public.accounts where user_id = $1", [ANN]), 1);
  assert.equal(await t.count("venue.staff where user_id = $1", [ANN]), 2);
  assert.equal(await t.count("public.audit_log where action = 'account.deleted'"), 0);
  // Two venues alone: both named.
  await t.pg.query("delete from venue.staff where venue_id = $1 and user_id = $2", [POCKET, CAL]);
  assert.equal((await t.send("account", ANN, "DELETE", "/api/v1/account", DELETE_ME)).error?.message, lastOwnerDeleteMessage(["Pocket Lounge", "The Rack"]));
  assert.equal(lastOwnerDeleteMessage(["Pocket Lounge", "The Rack"]), "You are the only owner of Pocket Lounge and The Rack. Make someone else an owner, or delete the venue account, before you delete your account.");
  await t.pg.close();
});

test("the way through, hand it on: once Bob is an owner, Ann's delete goes and Bob keeps the venue", async () => {
  const t = await setup();
  const promote = await t.send("venue", ANN, "PATCH", `/api/v1/venues/${RACK}/staff/${BOB}`, { role: "owner" });
  assert.equal(promote.status, 200);
  assert.deepEqual((await t.send("account", ANN, "GET", "/api/v1/account/deletion")).data, { halls: [] });
  const gone = await t.send("account", ANN, "DELETE", "/api/v1/account", DELETE_ME);
  assert.deepEqual(gone.data, { deleted: true, signInRemoved: true });
  assert.deepEqual(t.ended, [ANN]);
  assert.equal(await t.count("venue.staff where venue_id = $1 and role = 'owner'", [RACK]), 1);
  assert.equal(await t.count("venue.staff where user_id = $1", [ANN]), 0);
  await t.pg.close();
});

test("a race the check missed (another owner left meanwhile): still 422 naming the venue", async () => {
  // The first check reads nothing in the way; by the delete, Ann is alone again.
  let first = true;
  const t = await setup((store) => ({
    ...store,
    accounts: {
      ...store.accounts!,
      deletionCheck: async (userId: string) => {
        if (first) {
          first = false;
          return { halls: [] };
        }
        return store.accounts!.deletionCheck(userId);
      },
    },
  }));
  const r = await t.send("account", ANN, "DELETE", "/api/v1/account", DELETE_ME);
  assert.equal(r.status, 422);
  assert.equal(r.error?.message, lastOwnerDeleteMessage(["The Rack"]));
  assert.equal(await t.count("public.accounts where user_id = $1", [ANN]), 1, "the database refused it too");
  await t.pg.close();
});

test("the way through, close it: an owner deletes a venue account that keeps nothing, then their own account", async () => {
  const t = await setup();
  const path = `/api/v1/venues/${RACK}`;
  assert.equal((await t.send("venue", null, "DELETE", path, { confirm: "The Rack" })).status, 401);
  // Not on its staff, no such venue and a malformed id read the same.
  for (const [who, where] of [[CAL, path], [ANN, `/api/v1/venues/${NOWHERE}`], [ANN, "/api/v1/venues/not-an-id"]]) {
    const r = await t.send("venue", who, "DELETE", where, { confirm: "The Rack" });
    assert.equal(r.status, 403, where);
    assert.equal(r.error?.message, NOT_STAFF);
  }
  const manager = await t.send("venue", BOB, "DELETE", path, { confirm: "The Rack" });
  assert.equal(manager.status, 403);
  assert.equal(manager.error?.message, VENUE_DELETE_WORDS.notOwner);
  assert.equal((await t.send("venue", ANN, "DELETE", path)).status, 415, "the name is needed");
  assert.equal((await t.send("venue", ANN, "DELETE", path, { confirm: "The Rack", extra: 1 })).status, 400);
  const wrong = await t.send("venue", ANN, "DELETE", path, { confirm: "Pocket Lounge" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.error?.fields[0]?.path, "confirm");
  assert.equal(await t.count("venue.venues where id = $1", [RACK]), 1, "a wrong name changes nothing");
  const done = await t.send("venue", ANN, "DELETE", path, { confirm: "  the rack " });
  assert.deepEqual(done.data, { venueId: RACK, deleted: true });
  assert.equal(await t.count("venue.venues where id = $1", [RACK]), 0);
  assert.equal((await t.send("venue", ANN, "DELETE", path, { confirm: "The Rack" })).status, 403, "gone: NOT_STAFF");
  assert.deepEqual((await t.send("account", ANN, "GET", "/api/v1/account/deletion")).data, { halls: [] });
  assert.equal((await t.send("account", ANN, "DELETE", "/api/v1/account", DELETE_ME)).status, 200);
  await t.pg.close();
});

test("a venue account that keeps a member's record can't be deleted: 422 in plain words, nothing changed", async () => {
  const t = await setup();
  await t.pg.exec(`
    insert into public.membership_plans (id, venue_id, name, price_cents, currency, "interval") values ('33333333-0000-4000-8000-000000000001', '${RACK}', 'Monthly', 2500, 'CAD', 'month');
    insert into public.memberships (plan_id, venue_id, user_id, status, price_cents) values ('33333333-0000-4000-8000-000000000001', '${RACK}', '${CAL}', 'active', 2500);
  `);
  assert.deepEqual((await t.send("account", ANN, "GET", "/api/v1/account/deletion")).data, { halls: [{ venueId: RACK, name: "The Rack", removable: false }] });
  const r = await t.send("venue", ANN, "DELETE", `/api/v1/venues/${RACK}`, { confirm: "The Rack" });
  assert.equal(r.status, 422);
  assert.equal(r.error?.message, VENUE_DELETE_WORDS.hasRecords);
  assert.equal(await t.count("venue.venues where id = $1", [RACK]), 1);
  assert.equal(await t.count("public.memberships"), 1);
  await t.pg.close();
});
