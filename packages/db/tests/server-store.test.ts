// The server's store without a database: the order of its statements (a wrong
// key is answered before any lock), which errors mean "unavailable", and the
// RUNOUT_DATABASE_URL checks, which must never throw or print the value.

import test from "node:test";
import assert from "node:assert/strict";
import { storeOver, StoreUnavailable, unavailableCode, type Connection, type LockedEvent } from "../src/store.ts";
import { isConnectionString, storeFromEnv } from "../src/server.ts";

/** A connection that records every statement and answers the read with `row`. */
function recording(row: Record<string, unknown> | null) {
  const statements: string[] = [];
  const connection: Connection = {
    transaction: (fn) =>
      fn({
        async query(text) {
          statements.push(text.replace(/\s+/g, " ").trim());
          const rows = /^select k\.key_hash/.test(text.trim()) && row ? [row] : [];
          return { rows: rows as never[], count: rows.length };
        },
      }),
  };
  return { statements, store: storeOver(connection) };
}

const ROW = { key_hash: "stored-hash", rev: 3, last_save_id: null, last_save_hash: null };

test("an answer from before the lock ends the save without locking the row", async () => {
  const { statements, store } = recording(ROW);
  let ranUnderLock = false;
  const seen: (LockedEvent | null)[] = [];
  const answer = await store.withEventLocked(
    "event001",
    async () => {
      ranUnderLock = true;
      return "saved";
    },
    (row) => {
      seen.push(row);
      return "wrong-key";
    },
  );
  assert.equal(answer, "wrong-key");
  assert.equal(ranUnderLock, false);
  assert.deepEqual(seen, [{ keyHash: "stored-hash", rev: 3, lastSaveId: null, lastSaveHash: null }]);
  assert.ok(!statements.some((s) => /for update/.test(s)), statements.join("\n"));
});

test("with no answer from before the lock, the row is locked and read again before the save is judged", async () => {
  const { statements, store } = recording(ROW);
  const answer = await store.withEventLocked("event001", async (row) => `under lock at ${row?.rev}`, () => undefined);
  assert.equal(answer, "under lock at 3");
  const kinds = statements.map((s) => (/^set local/.test(s) ? "limit" : /for update/.test(s) ? "lock" : /^select k\.key_hash/.test(s) ? "read" : s));
  assert.deepEqual(kinds, ["limit", "limit", "read", "lock", "read"]);
});

test("auth and pooler refusals, timeouts and lost connections are unavailable; other errors are bugs", async () => {
  const err = (code: string, message = "x") => Object.assign(new Error(message), { code });
  for (const code of ["28P01", "28000", "57P01", "57014", "55P03", "53300", "08006", "CONNECTION_CLOSED", "CONNECTION_DESTROYED", "CONNECT_TIMEOUT", "QUERY_TIMEOUT", "ECONNREFUSED"]) {
    assert.equal(unavailableCode(err(code)), code, code);
  }
  assert.equal(unavailableCode(err("XX000", "Tenant or user not found")), "XX000", "Supavisor: unknown project or user");
  assert.equal(unavailableCode(err("XX000", "unexpected internal error")), null, "any other XX000 is a bug");
  for (const code of ["23505", "23514", "42501", ""]) assert.equal(unavailableCode(err(code)), null, code || "no code");

  const failing = (e: Error) => storeOver({ transaction: async () => Promise.reject(e) });
  await assert.rejects(failing(err("28P01", "password authentication failed for user")).withEventLocked("event001", async () => 1), (e: unknown) => e instanceof StoreUnavailable && e.code === "28P01");
  await assert.rejects(failing(err("23514")).withEventLocked("event001", async () => 1), (e: unknown) => !(e instanceof StoreUnavailable));
});

const HOST = "aws-0-ca-central-1.pooler.supabase.com:6543/postgres";
const SECRET = "Sup3rS3cret";

test("a connection string with an unescaped #, space, [, @ or a stray % in the password is not valid", () => {
  for (const bad of [
    `postgres://runout_server.ref:${SECRET}#x@${HOST}`,
    `postgres://runout_server.ref:${SECRET} x@${HOST}`,
    `postgres://runout_server.ref:${SECRET}[x@${HOST}`,
    `postgres://runout_server.ref:${SECRET}]x@${HOST}`,
    `postgres://runout_server.ref:${SECRET}%zz@${HOST}`,
    `postgres://runout_server.ref:${SECRET}%@${HOST}`,
    `postgres://runout_server.ref:${SECRET}%ff@${HOST}`,
    `postgres://runout_server.ref:${SECRET}@x@${HOST}`,
    `postgres://runout_server.ref:${SECRET}@`,
    "https://example.com",
    "",
  ]) {
    assert.equal(isConnectionString(bad), false, bad);
  }
  for (const good of [
    `postgres://runout_server.ref:${SECRET}@${HOST}`,
    `postgresql://runout_server.ref:${SECRET}%23x%20y%5B%40@${HOST}`,
    `postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=require`,
    "postgres://runout_server@127.0.0.1:5432/postgres",
  ]) {
    assert.equal(isConnectionString(good), true, good);
  }
});

test("a bad RUNOUT_DATABASE_URL never throws: the routes get no store, and one fixed line is logged without the value", () => {
  const warnings: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    for (const password of [`${SECRET}#x`, `${SECRET} x`, `${SECRET}[x`, `${SECRET}%zz`]) {
      const env = { RUNOUT_DATABASE_URL: `postgres://runout_server.ref:${password}@${HOST}` };
      assert.equal(storeFromEnv(env), null, password);
    }
  } finally {
    console.warn = original;
  }
  assert.deepEqual(warnings, [["RUNOUT_DATABASE_URL is not a valid connection string: the /api/v1 routes answer use-legacy and reach no database."]]);
  assert.ok(!JSON.stringify(warnings).includes(SECRET));
});

test("a valid RUNOUT_DATABASE_URL gives a store without connecting yet", () => {
  assert.ok(storeFromEnv({ RUNOUT_DATABASE_URL: `postgres://runout_server.ref:${SECRET}%23x@${HOST}` }));
});
