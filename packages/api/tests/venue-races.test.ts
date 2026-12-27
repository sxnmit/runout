// Real races for the venue routes (logic migration slice 5), on a real
// Postgres 16 with one connection per caller, connected as runout_server the
// way the deployed server is. PGlite is a single connection, so it cannot
// race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts. As in the sign-up races, a holder
// connection locks the venue's row first, every caller is seen waiting on a
// lock, and then the holder lets go, so each race is certain rather than
// likely. Postgres does not promise which waiter goes first, so these assert
// only what the design guarantees.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { INVITE_REFUSALS, NOT_STAFF } from "@runout/domain/venue-access";
import { handleVenue } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";

/** User n's id: 00000000-0000-4000-8000-0000000000nn (hex). */
const user = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ANN = user(1);
const BOB = user(2);
const DEE = user(4);
const USERS = 40;

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "race", alg: "ES256", use: "sig" };
  return { key: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

const token = (sub: string) => {
  const iat = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "race", typ: "JWT" })
    .sign(keys.key);
};

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  const users = Array.from({ length: USERS }, (_, i) => `('${user(i + 1)}')`).join(", ");
  cluster.psqlFile("base", supabaseLike(`alter role runout_server login; insert into auth.users (id) values ${users};`));
});

after(() => cluster?.stop());

type Answer<T = unknown> = { status: number; body: { data?: T; error?: { code: string; message: string } } };

/** A fresh database, `count` callers each with their own server connection, and an admin connection. */
function arena(count: number) {
  const { dir, port } = cluster as Cluster;
  const database = `venue_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const legacy = postgres({ host: dir, port, user: "postgres", database, max: count, onnotice: () => {} });
  const stores = Array.from({ length: count }, () => postgresStore({ host: dir, port, user: "runout_server", database }));
  /** Caller `caller` sends as user `as`, with a fresh token, or with `bearer` when given. */
  const call = async <T>(caller: number, as: string, method: string, path: string, body?: unknown, bearer?: string): Promise<Answer<T>> => {
    const headers: Record<string, string> = { authorization: `Bearer ${bearer ?? (await token(as))}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await handleVenue(
      new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      { store: stores[caller], limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks: keys.jwks, secret: null } },
    );
    return { status: response.status, body: (await response.json()) as Answer<T>["body"] };
  };
  /** Runs `fn` as a signed-in user through the app's role, the way the venue app reaches the old functions and tables. */
  const asUser = <T>(as: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    legacy.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${as}, true)`;
      await tx`set local role authenticated`;
      return fn(tx);
    }) as Promise<T>;
  /** A venue made through the route by Ann, with `members` invited and accepted through the routes. */
  const venue = async (members: [string, string][] = []) => {
    const made = await call<{ venue: { id: string } }>(0, ANN, "POST", "/api/v1/venues", { name: "Race Hall", timezone: "America/Toronto" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const id = made.body.data!.venue.id;
    for (const [who, role] of members) {
      const invited = await call<{ token: string }>(0, ANN, "POST", `/api/v1/venues/${id}/invites`, { role });
      assert.equal((await call(0, who, "POST", "/api/v1/invites/accept", { token: invited.body.data!.token })).status, 200);
    }
    return id;
  };
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Locks the venue's row as keep_an_owner does; `run` may change things in the same transaction before it lets go. */
  const hold = async (id: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from venue.venues where id = ${id} for update`;
    return async (run?: (sql: postgres.ReservedSql) => Promise<unknown>) => {
      if (run) await run(holder);
      await holder`commit`;
      holder.release();
    };
  };
  const staff = async (id: string) =>
    (await admin<{ user_id: string; role: string }[]>`select user_id::text, role from venue.staff where venue_id = ${id} order by user_id`).map(
      (r) => `${r.user_id}:${r.role}`,
    );
  const close = async () => {
    await admin.end();
    await legacy.end();
  };
  return { admin, call, asUser, venue, blocked, hold, staff, close };
}

test("race: 20 people accept one invite through the route and 5 the old way at once: exactly one joins", { skip }, async () => {
  const { call, asUser, venue, blocked, hold, staff, admin, close } = arena(21);
  const id = await venue();
  const invite = await call<{ token: string; inviteId: string }>(0, ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "manager" });
  const link = invite.body.data!.token;

  const release = await hold(id);
  const viaRoute = Array.from({ length: 20 }, (_, i) => call(i + 1, user(10 + i), "POST", "/api/v1/invites/accept", { token: link }));
  const viaOld = Array.from({ length: 5 }, (_, i) =>
    asUser(user(30 + i), (tx) => tx`select venue.accept_invite(${link})`).then(
      () => "joined",
      (e: Error) => e.message,
    ),
  );
  await blocked(25);
  await release();
  const routed = await Promise.all(viaRoute);
  const old = await Promise.all(viaOld);

  const winners = routed.filter((a) => a.status === 200).length + old.filter((m) => m === "joined").length;
  assert.equal(winners, 1, JSON.stringify({ routed: routed.map((a) => a.status), old }));
  for (const a of routed.filter((r) => r.status !== 200)) {
    assert.equal(a.status, 422, JSON.stringify(a.body));
    assert.equal(a.body.error?.message, INVITE_REFUSALS.used);
  }
  for (const m of old.filter((r) => r !== "joined")) assert.equal(m, INVITE_REFUSALS.used);

  const members = await staff(id);
  assert.equal(members.length, 2, members.join());
  const [row] = await admin<{ accepted_by: string }[]>`select accepted_by::text from venue.invites where id = ${invite.body.data!.inviteId}`;
  assert.ok(members.includes(`${row.accepted_by}:manager`), "the one who joined is the one the invite names");
  await close();
});

test("race: an invite accepted through the route and the old way, the route first in line: no deadlock, one joins", { skip }, async () => {
  const { call, asUser, venue, blocked, hold, staff, close } = arena(2);
  const id = await venue();
  for (let round = 0; round < 3; round++) {
    const link = (await call<{ token: string }>(0, ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "staff" })).body.data!.token;
    // The route's caller waits on the venue first; the old function then locks the invite and
    // waits to check its new staff row's venue. The route locks the venue `for no key update`,
    // which a foreign key check does not wait for, so the two never wait on each other in
    // opposite orders.
    const release = await hold(id);
    const routed = call(1, user(10 + round), "POST", "/api/v1/invites/accept", { token: link });
    await blocked(1);
    const old = asUser(user(20 + round), (tx) => tx`select venue.accept_invite(${link})`).then(
      () => "joined",
      (e: Error) => e.message,
    );
    await blocked(2);
    await release();
    const [answer, oldResult] = await Promise.all([routed, old]);
    assert.ok([200, 422].includes(answer.status), JSON.stringify(answer.body));
    assert.equal((answer.status === 200 ? 1 : 0) + (oldResult === "joined" ? 1 : 0), 1, JSON.stringify({ answer: answer.body, oldResult }));
  }
  assert.equal((await staff(id)).length, 4);
  await close();
});

test("race: two owners demote each other at once, through the route and the old way: one owner remains", { skip }, async () => {
  const { call, asUser, venue, blocked, hold, staff, close } = arena(4);

  // Both through the route: each demotes the other, and each removes the other.
  for (const [method, body] of [
    ["PATCH", { role: "staff" }],
    ["DELETE", undefined],
  ] as const) {
    const id = await venue([[BOB, "owner"]]);
    const release = await hold(id);
    const both = [call(1, ANN, method, `/api/v1/venues/${id}/staff/${BOB}`, body), call(2, BOB, method, `/api/v1/venues/${id}/staff/${ANN}`, body)];
    await blocked(2);
    await release();
    const answers = await Promise.all(both);
    // The second to get the lock is no longer an owner (or no longer on the staff) when its turn comes.
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 403], JSON.stringify(answers.map((a) => a.body)));
    const lost = answers.find((a) => a.status === 403);
    assert.equal(lost?.body.error?.message, method === "PATCH" ? "Only an owner of this venue can change someone's role." : NOT_STAFF);
    const owners = (await staff(id)).filter((s) => s.endsWith(":owner"));
    assert.equal(owners.length, 1, `${method}: ${owners.join()}`);
  }

  // One through the route, one the old way (an update the staff policy allows, guarded by keep_an_owner).
  const id = await venue([[BOB, "owner"]]);
  const release = await hold(id);
  const routed = call(1, ANN, "PATCH", `/api/v1/venues/${id}/staff/${BOB}`, { role: "manager" });
  // The staff policy lets only an owner update: once Bob is not one, the update changes no row.
  const old = asUser(BOB, (tx) => tx`update venue.staff set role = 'manager' where venue_id = ${id} and user_id = ${ANN}`).then(
    (r) => (r.count === 1 ? "demoted" : "no row"),
    (e: Error) => e.message,
  );
  await blocked(2);
  await release();
  const [answer, oldResult] = await Promise.all([routed, old]);
  const owners = (await staff(id)).filter((s) => s.endsWith(":owner"));
  assert.equal(owners.length, 1, JSON.stringify({ answer: answer.body, oldResult, owners }));
  assert.ok((answer.status === 200) !== (oldResult === "demoted"), "exactly one of the two went through");
  if (answer.status !== 200) assert.equal(answer.status, 403, JSON.stringify(answer.body));
  // The old way, once Ann's change went first, is refused by the policy or by keep_an_owner.
  if (answer.status === 200) assert.ok(oldResult === "no row" || /owner/i.test(oldResult), oldResult);
  await close();
});

test("race: a member removed while their change waits is refused when its turn comes, and every request after", { skip }, async () => {
  const { call, venue, blocked, hold, staff, admin, close } = arena(6);
  const id = await venue([[DEE, "manager"]]);

  // Dee's changes have passed the first look at her role and wait on the venue's lock;
  // the holder removes her before letting go.
  const release = await hold(id);
  const waiting = Array.from({ length: 5 }, (_, i) => call(i + 1, DEE, "PATCH", `/api/v1/venues/${id}`, { taxRateBp: 100 + i }));
  await blocked(5);
  await release((sql) => sql`delete from venue.staff where venue_id = ${id} and user_id = ${DEE}`);
  for (const answer of await Promise.all(waiting)) {
    assert.equal(answer.status, 403, JSON.stringify(answer.body));
    assert.equal(answer.body.error?.message, NOT_STAFF);
  }
  const [{ tax }] = await admin<{ tax: number }[]>`select tax_rate_bp as tax from venue.venues where id = ${id}`;
  assert.equal(tax, 0, "none of the waiting changes was written");

  // Removed through the route while her request is in flight: whatever order the two
  // take, her next request, with the same still-valid token, is refused.
  const readmit = await call<{ token: string }>(0, ANN, "POST", `/api/v1/venues/${id}/invites`, { role: "manager" });
  assert.equal((await call(0, DEE, "POST", "/api/v1/invites/accept", { token: readmit.body.data!.token })).status, 200);
  const deeToken = await token(DEE);
  const send = (caller: number, taxRateBp: number) => call(caller, DEE, "PATCH", `/api/v1/venues/${id}`, { taxRateBp }, deeToken).then((a) => a.status);
  const release2 = await hold(id);
  const removal = call(1, ANN, "DELETE", `/api/v1/venues/${id}/staff/${DEE}`);
  const change = send(2, 7);
  await blocked(2);
  await release2();
  assert.equal((await removal).status, 200);
  assert.ok([200, 403].includes(await change));
  assert.equal(await send(3, 8), 403);
  assert.deepEqual(await staff(id), [`${ANN}:owner`]);
  await close();
});

test("race: an owner deletes their account while the other owner steps down: exactly one goes through, the venue keeps an owner (0246)", { skip }, async () => {
  const { call, venue, blocked, hold, staff, close } = arena(3);
  const { dir, port } = cluster as Cluster;
  // arena() just made this database; the account delete gets its own server connection to it.
  const accounts = postgresStore({ host: dir, port, user: "runout_server", database: `venue_race_${databases}` }).accounts!;
  // Each order of arrival: Bob's step-down queued first (the case that broke before 0246 locked the
  // venues: his change went first and Ann's delete then hit keep_an_owner), then Ann's delete first.
  for (const bobFirst of [true, true, false]) {
    const id = await venue([[BOB, "owner"]]);
    const release = await hold(id);
    const startDelete = () =>
      accounts.delete(ANN).then(
        (r) => r,
        (e: Error) => `threw ${e.message}`,
      );
    let deleting: Promise<string> | null = bobFirst ? null : startDelete();
    if (!bobFirst) await blocked(1);
    const stepping = call(1, BOB, "PATCH", `/api/v1/venues/${id}/staff/${BOB}`, { role: "staff" });
    if (bobFirst) {
      await blocked(1);
      deleting = startDelete();
    }
    await blocked(2);
    await release();
    const [deleted, stepped] = await Promise.all([deleting, stepping]);
    const owners = (await staff(id)).filter((s) => s.endsWith(":owner"));
    assert.equal(owners.length, 1, JSON.stringify({ deleted, stepped: stepped.body, owners }));
    // Never a raw database error: one of the two is refused in plain words.
    assert.ok(deleted === "deleted" || deleted === "last-owner", String(deleted));
    if (deleted === "deleted") {
      assert.equal(stepped.status, 422, JSON.stringify(stepped.body));
      assert.deepEqual(owners, [`${BOB}:owner`]);
    } else {
      assert.equal(stepped.status, 200, JSON.stringify(stepped.body));
      assert.deepEqual(owners, [`${ANN}:owner`]);
    }
    if (deleted === "deleted") break; // Ann is gone; a next round would have no Ann.
  }
  await close();
});
