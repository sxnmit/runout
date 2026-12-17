// The server's store without a database: the order of its statements (a wrong
// key is answered before any lock), which errors mean "unavailable", the
// RUNOUT_DATABASE_URL checks, which must never throw or print the value, and
// the driver options a URL gets (TLS on unless a local URL turns it off).

import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { storeOver, StoreUnavailable, unavailableCode, type Connection, type LockedEvent, type Result, type Statement } from "../src/store.ts";
import { asText, connectionOptions, isConnectionString, parseConnectionString, postgresStore, reconnectBackoff, storeFromEnv } from "../src/server.ts";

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
  const kinds = statements.map((s) =>
    /^select set_config\(/.test(s) ? "limits" : /for update/.test(s) ? "lock" : /^select k\.key_hash/.test(s) ? "read" : / as players from /.test(s) ? "players" : s,
  );
  // The stored players' names are read only once the lock is held (#166).
  assert.deepEqual(kinds, ["limits", "read", "lock", "read", "players"]);
  // One round trip sets all three, each local to the transaction (the third argument, true).
  assert.equal(
    statements[0],
    "select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)",
  );
});

/** A connection that records every statement and answers the key read, the copies read and the revision read. */
function recordingReads(keyHash: string | null | undefined) {
  const statements: string[] = [];
  const connection: Connection = {
    transaction: (fn) =>
      fn({
        async query(text) {
          const s = text.replace(/\s+/g, " ").trim();
          statements.push(s);
          const exists = keyHash !== undefined;
          const rows = !exists
            ? []
            : /^select k\.key_hash/.test(s)
              ? [{ key_hash: keyHash }]
              : /^select k\.private, t\.state, t\.rev/.test(s)
                ? [{ private: { id: "event001" }, state: { id: "event001" }, rev: "4" }]
                : /^select rev from/.test(s)
                  ? [{ rev: 4 }]
                  : [];
          return { rows: rows as never[], count: rows.length };
        },
      }),
  };
  const kinds = () =>
    statements.map((s) => (/^select set_config\(/.test(s) ? "limits" : /for update/.test(s) ? "lock" : /^select k\.key_hash/.test(s) ? "key" : /^select k\.private/.test(s) ? "copies" : /^select rev/.test(s) ? "rev" : s));
  return { kinds, store: storeOver(connection) };
}

test("a load reads the key first, and both copies with their revision in one statement only when the key is allowed; it never locks", async () => {
  const allowed = recordingReads("stored-hash");
  const asked: (string | null)[] = [];
  const loaded = await allowed.store.loadEvent("event001", (hash) => (asked.push(hash), hash === "stored-hash"));
  assert.deepEqual(loaded, { priv: { id: "event001" }, pub: { id: "event001" }, rev: 4 });
  assert.deepEqual(asked, ["stored-hash"]);
  assert.deepEqual(allowed.kinds(), ["limits", "key", "copies"]);

  const refused = recordingReads("stored-hash");
  assert.equal(await refused.store.loadEvent("event001", () => false), "refused");
  assert.deepEqual(refused.kinds(), ["limits", "key"], "a wrong key never reads a copy");

  const noKeyRow = recordingReads(null);
  const seen: (string | null)[] = [];
  assert.equal(await noKeyRow.store.loadEvent("event001", (hash) => (seen.push(hash), false)), "refused");
  assert.deepEqual(seen, [null], "an event with no key row is asked about as null");

  const missing = recordingReads(undefined);
  assert.equal(await missing.store.loadEvent("event001", () => true), null);
  assert.deepEqual(missing.kinds(), ["limits", "key"]);
});

test("the revision read is one statement under the usual limits, and null for no such event", async () => {
  const found = recordingReads("stored-hash");
  assert.equal(await found.store.readRev("event001"), 4);
  assert.deepEqual(found.kinds(), ["limits", "rev"]);
  assert.equal(await recordingReads(undefined).store.readRev("event001"), null);
});

test("a load or revision read that cannot reach the database is unavailable; any other error is a bug", async () => {
  const failing = (code: string) =>
    storeOver({
      transaction: async () => {
        throw Object.assign(new Error("boom"), { code });
      },
    });
  await assert.rejects(failing("57014").loadEvent("event001", () => true), (e) => e instanceof StoreUnavailable && e.code === "57014");
  await assert.rejects(failing("ECONNREFUSED").readRev("event001"), (e) => e instanceof StoreUnavailable && e.code === "ECONNREFUSED");
  await assert.rejects(failing("42501").loadEvent("event001", () => true), (e) => !(e instanceof StoreUnavailable));
});

test("auth and pooler refusals, timeouts and lost connections are unavailable; other errors are bugs", async () => {
  const err = (code: string, message = "x") => Object.assign(new Error(message), { code });
  for (const code of ["28P01", "28000", "25P03", "SSL_NOT_SUPPORTED", "57P01", "57014", "55P03", "53300", "08006", "CONNECTION_CLOSED", "CONNECTION_DESTROYED", "CONNECT_TIMEOUT", "QUERY_TIMEOUT", "ECONNREFUSED"]) {
    assert.equal(unavailableCode(err(code)), code, code);
  }
  // Setup mistakes like a refused login: verify-full certificate failures (Node's TLS codes), no such database, an unreachable address family.
  for (const code of [
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "SELF_SIGNED_CERT_IN_CHAIN",
    "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "CERT_HAS_EXPIRED",
    "3D000",
    "EAFNOSUPPORT",
  ]) {
    assert.equal(unavailableCode(err(code)), code, code);
  }
  // Postgres rolled the transaction back to break a deadlock or a serialization clash: asking again goes through.
  for (const code of ["40P01", "40001"]) assert.equal(unavailableCode(err(code)), code, code);
  await assert.rejects(
    storeOver({ transaction: async () => Promise.reject(err("40P01", "deadlock detected")) }).withSignupLocked("event001", "4165550101", async () => 1),
    (e: unknown) => e instanceof StoreUnavailable && e.code === "40P01",
  );
  for (const code of ["3D0001", "CERT_HAS_EXPIRED_X", "42P01", "40P010", "40002"]) assert.equal(unavailableCode(err(code)), null, `${code} is not unavailable`);
  assert.equal(unavailableCode(err("XX000", "Tenant or user not found")), "XX000", "Supavisor: unknown project or user");
  assert.equal(unavailableCode(err("XX000", "unexpected internal error")), null, "any other XX000 is a bug");
  for (const code of ["23505", "23514", "42501", ""]) assert.equal(unavailableCode(err(code)), null, code || "no code");

  const failing = (e: Error) => storeOver({ transaction: async () => Promise.reject(e) });
  await assert.rejects(failing(err("28P01", "password authentication failed for user")).withEventLocked("event001", async () => 1), (e: unknown) => e instanceof StoreUnavailable && e.code === "28P01");
  await assert.rejects(failing(err("23514")).withEventLocked("event001", async () => 1), (e: unknown) => !(e instanceof StoreUnavailable));
  await assert.rejects(failing(err("DEPTH_ZERO_SELF_SIGNED_CERT", "self-signed certificate")).withEventLocked("event001", async () => 1), (e: unknown) => e instanceof StoreUnavailable && e.code === "DEPTH_ZERO_SELF_SIGNED_CERT");
});

/**
 * A connection that sends in round trips, as server.ts does: each batch (and
 * each lone query) is one trip, a commit rides with the batch that asks for
 * it, and a transaction left open is committed in a trip of its own. Each
 * trip is written down as the kinds of statement in it, so a test can see
 * how many round trips the event's lock is held across. Answers are given by
 * `answer`, by statement text.
 */
function roundTrips(answer: (text: string) => Result) {
  const trips: string[][] = [];
  const kind = (text: string) => {
    const t = text.replace(/\s+/g, " ").trim();
    return /^select set_config\(/.test(t)
      ? "limits"
      : /^select k\.key_hash, t\.rev/.test(t)
        ? "read"
        : /^select \(select case when jsonb_typeof\(s\.private/.test(t)
          ? "names"
      : /^with swept/.test(t)
        ? "limit"
        : /for update$/.test(t)
          ? "lock"
          : /for share$/.test(t)
            ? "event row"
            : /^select to_regprocedure\('public\.server_signup_code/.test(t)
              ? "has code"
              : /^select public\.server_signup_code\(/.test(t)
                ? "code"
                : /^insert into public\.players/.test(t)
            ? "add player"
            : /^insert into public\.registrations/.test(t)
              ? "add sign-up"
              : /^insert into public\.signup_settings/.test(t)
                ? "add settings"
                : /^update public\.signup_settings/.test(t)
                  ? "put settings"
                  : /^update public\.registrations set status = \$3/.test(t)
                    ? "set status"
                    : /^update public\.registrations set status = 'confirmed'/.test(t)
                      ? "promote"
                      : /^select \(select count\(\*\)/.test(t)
                        ? "read line"
                        : /^select t\.state ->> 'status'/.test(t)
                          ? "read sign-up"
                          : /^select s\.open, s\.cap/.test(t)
                            ? "read summary"
                            : /^select k\.key_hash, t\.state ->> 'kind'/.test(t)
                              ? "read key"
                              : t;
  };
  const connection: Connection = {
    async transaction(fn) {
      let committed = false;
      let begun = false;
      const trip = (statements: Statement[], commit: boolean) => {
        const kinds = statements.map((s) => kind(s.text));
        trips.push([...(begun ? [] : ["begin"]), ...kinds, ...(commit ? ["commit"] : [])]);
        begun = true;
        committed ||= commit;
        return statements.map((s) => answer(s.text));
      };
      const value = await fn({
        async query(text) {
          return trip([{ text }], false)[0] as never;
        },
        async batch(statements, options) {
          return trip(statements, options?.commit === true);
        },
      });
      if (begun && !committed) trips.push(["commit"]);
      return value;
    },
  };
  return { trips, store: storeOver(connection) };
}

const none: Result = { rows: [], count: 0 };

test("a sign-up holds the event's lock across one round trip: the lock and the read go together, then the writes with the commit", async () => {
  const { trips, store } = roundTrips((text) =>
    /for update$/.test(text.trim())
      ? { rows: [{ open: true, cap: 12 }], count: 1 }
      : /^\s*select t\.state/.test(text)
        ? { rows: [{ status: "setup", rows: 3, confirmed: 3, existing: null }], count: 1 }
        : /^\s*insert into public\.registrations/.test(text)
          ? { rows: [{ id: "r1" }], count: 1 }
          : /^\s*with swept/.test(text)
            ? { rows: [{ counts: { a: 1 }, blocked_until: null }], count: 1 }
            : /^\s*select to_regprocedure/.test(text)
              ? { rows: [{ has_code: true }], count: 1 }
              : /^\s*select public\.server_signup_code/.test(text)
                ? { rows: [{ code: "c0de" }], count: 1 }
                : none,
  );
  const person = { name: "Ann", phone: "416-555-0101", phoneKey: "4165550101", email: null, fargoId: null, fargoRating: null, skill: null };
  const check = { counters: [{ bucket: "a", windowStart: new Date(0), windowEnd: new Date(1) }], blocks: [], now: new Date(0), sweepBefore: new Date(0), sweepBatch: 5 };
  await store.withSignupLocked(
    "event001",
    "4165550101",
    async (row, write) => {
      assert.equal(row.confirmed, 3);
      assert.equal(await write.add(person, "confirmed"), "c0de");
    },
    async (limit) => void (await limit(check)),
  );
  assert.deepEqual(trips, [
    ["begin", "limits", "limit"],
    ["lock", "event row", "read sign-up", "has code"],
    ["add player", "add sign-up", "code", "commit"],
  ]);
});

test("a save holds the event's lock across one round trip: the lock, the read and the stored names go together (#166)", async () => {
  const answers = (text: string): Result =>
    /^\s*select k\.key_hash, t\.rev/.test(text)
      ? { rows: [{ key_hash: "h", rev: 3, last_save_id: null, last_save_hash: null }], count: 1 }
      : /^\s*select \(select case when jsonb_typeof/.test(text)
        ? { rows: [{ status: "setup", players: [{ id: "p1", name: "Ann Lee" }] }], count: 1 }
        : none;
  const plain = roundTrips(answers);
  await plain.store.withEventLocked("event001", async (row) => {
    assert.equal(row?.rev, 3);
    assert.equal(row?.status, "setup");
    assert.deepEqual(row?.players, [{ id: "p1", name: "Ann Lee" }]);
  });
  assert.deepEqual(plain.trips, [["begin", "limits", "lock", "read", "names"], ["commit"]]);

  // With the early check: one plain read first (it never waits on the lock), then the same one trip under the lock.
  const early = roundTrips(answers);
  await early.store.withEventLocked(
    "event001",
    async (row) => assert.equal(row?.rev, 3),
    () => undefined,
  );
  assert.deepEqual(early.trips, [["begin", "limits", "read"], ["lock", "read", "names"], ["commit"]]);

  // No such event: nothing is read as stored names.
  const missing = roundTrips(() => none);
  await missing.store.withEventLocked("event001", async (row) => assert.equal(row, null));
  assert.deepEqual(missing.trips, [["begin", "limits", "lock", "read", "names"], ["commit"]]);
});

test("a director's change holds the event's lock across one round trip: lock, change and line together, then promotion with the commit", async () => {
  const answers = (text: string): Result =>
    /^\s*select k\.key_hash/.test(text)
      ? { rows: [{ key_hash: "h", kind: null }], count: 1 }
      : /for update$/.test(text.trim())
        ? { rows: [{ open: true, cap: 2 }], count: 1 }
        : /^\s*update public\.registrations set status = \$3/.test(text)
          ? { rows: [], count: 1 }
          : /^\s*update public\.signup_settings/.test(text)
            ? { rows: [], count: 1 }
            : /^\s*select \(select count/.test(text)
              ? { rows: [{ confirmed: 1, waiting: [{ id: "w1", at: 5 }] }], count: 1 }
              : /^\s*update public\.registrations set status = 'confirmed'/.test(text)
                ? { rows: [], count: 1 }
                : /^\s*select s\.open, s\.cap/.test(text)
                  ? { rows: [{ open: true, cap: 2, name: null, date: null, entry_fee: null, status: null, confirmed: ["A", "B"], waitlisted: 0 }], count: 1 }
                  : none;

  const status = roundTrips(answers);
  await status.store.withSignupAdmin("event001", () => true, async (_event, write) => {
    const { settings, changed, line } = await write.setStatus("r1", "withdrawn");
    assert.deepEqual([settings, changed, line], [{ open: true, cap: 2 }, true, { confirmed: 1, waiting: [{ id: "w1", at: 5 }] }]);
    await write.finish(["w1"]);
  });
  assert.deepEqual(status.trips, [
    ["begin", "limits", "read key"],
    ["lock", "event row", "set status", "read line"],
    ["promote", "commit"],
  ]);

  const settings = roundTrips(answers);
  const summary = await settings.store.withSignupAdmin("event001", () => true, async (_event, write) => {
    const line = await write.putSettings(true, 2);
    return write.finish(line.waiting.map((w) => w.id), { summary: true });
  });
  assert.deepEqual(summary !== null && summary !== "refused" && summary.confirmed, ["A", "B"]);
  assert.deepEqual(settings.trips, [
    ["begin", "limits", "read key"],
    ["add settings", "lock", "event row", "put settings", "read line"],
    ["promote", "read summary", "commit"],
  ]);
});

test("a request's own limit check is one round trip, the commit with it", async () => {
  const { trips, store } = roundTrips(() => ({ rows: [{ counts: {}, blocked_until: null }], count: 1 }));
  await store.limit({ counters: [], blocks: ["key-block:x"], now: new Date(0), sweepBefore: new Date(0), sweepBatch: 5 });
  assert.deepEqual(trips, [["begin", "limits", "limit", "commit"]]);
});

test("every parameter goes to the server as text, so no statement waits on a describe round trip", () => {
  assert.equal(asText(null), null);
  assert.equal(asText(undefined), null);
  assert.equal(asText("Ann"), "Ann");
  assert.equal(asText(12), "12");
  assert.equal(asText(false), "false");
  assert.equal(asText(new Date(Date.UTC(2026, 11, 16, 1, 2, 3))), "2026-12-16T01:02:03.000Z");
  assert.equal(asText({ ids: ["a", "b"] }), '{"ids":["a","b"]}');
  assert.equal(asText([{ bucket: "x" }]), '[{"bucket":"x"}]');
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
    `postgres://:${SECRET}@${HOST}`,
    `postgres://@${HOST}`,
    `postgres://${HOST}`,
    `postgres://runout_server.ref:${SECRET}@${HOST.replace(":6543", ":6543,")}`,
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

test("the user and password are read up to the last @ and split at the first colon, and a user is required", () => {
  assert.deepEqual(parseConnectionString(`postgres://runout_server.ref:pa%40ss:wo%3Ard@${HOST}?sslmode=require`), {
    user: "runout_server.ref",
    password: "pa@ss:wo:rd",
    hosts: ["aws-0-ca-central-1.pooler.supabase.com"],
    sslmode: "require",
    sslrootcert: null,
  });
  assert.deepEqual(parseConnectionString("postgres://runout_server@[::1]:5432,LocalHost/postgres"), {
    user: "runout_server",
    password: "",
    hosts: ["::1", "localhost"],
    sslmode: null,
    sslrootcert: null,
  });
  assert.equal(parseConnectionString(`postgres://:${SECRET}@${HOST}`), null, "no user");
  assert.equal(parseConnectionString(`postgres://%41:${SECRET}@${HOST}`)?.user, "A", "an escaped user decodes");
});

test("a URL connects with TLS required unless it sets sslmode, and the login is passed as parsed", () => {
  const url = `postgres://runout_server.ref:${SECRET}%23x@${HOST}`;
  assert.deepEqual(connectionOptions(url), { ok: true, options: { user: "runout_server.ref", pass: `${SECRET}#x`, ssl: "require" } });
  const ssl = (u: string) => {
    const read = connectionOptions(u);
    return read.ok ? read.options.ssl : read.reason;
  };
  assert.equal(ssl(`${url}?sslmode=require`), "require");
  assert.equal(ssl(`${url}?sslmode=verify-full`), "verify-full");
  assert.equal(ssl(`${url}?sslmode=verify-ca`), "verify-full", "postgres.js has no verify-ca; it checks the host name too");
  assert.equal(ssl(`${url}?application_name=x&sslmode=require`), "require");
  // A root certificate with no sslmode means check the server against it, as libpq does.
  assert.equal(ssl(`${url}?sslrootcert=/etc/ssl/supabase.crt`), "verify-full");
  assert.equal(ssl(`${url}?sslrootcert=system`), "verify-full");
  assert.equal(ssl(`${url}?sslrootcert=`), "require", "an empty sslrootcert is no certificate");
  assert.equal(ssl(`${url}?sslmode=require&sslrootcert=/etc/ssl/supabase.crt`), "require", "an explicit sslmode wins");
  assert.equal(ssl(`${url}?sslmode=verify-full&sslrootcert=/etc/ssl/supabase.crt`), "verify-full");
});

test("a query that sets the host, port, login or database is not valid: the driver would read it before the authority", () => {
  const read = (u: string) => {
    const r = connectionOptions(u);
    return r.ok ? r.options.ssl : r.reason;
  };
  // The Reviewer's case: every check saw localhost, the driver would reach db.example.com in plain text.
  assert.equal(parseConnectionString("postgres://u:p@localhost:5432/postgres?sslmode=disable&host=db.example.com"), null);
  assert.equal(read("postgres://u:p@localhost:5432/postgres?sslmode=disable&host=db.example.com"), "invalid");
  // An empty password in the authority falls through to ?password= in the driver.
  assert.equal(parseConnectionString(`postgres://runout_server.ref@${HOST}?password=${SECRET}`), null);
  assert.equal(parseConnectionString(`postgres://runout_server.ref:@${HOST}?sslmode=require&password=${SECRET}`), null);
  for (const key of ["host", "hostaddr", "port", "user", "password", "dbname"]) {
    for (const url of [
      `postgres://runout_server.ref:${SECRET}@${HOST}?${key}=x`,
      `postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=require&${key}=x`,
      `postgres://runout_server@127.0.0.1:5432/postgres?sslmode=disable&${key}=`,
      `postgresql://runout_server@localhost?${key}=10.0.0.5`,
    ]) {
      assert.equal(parseConnectionString(url), null, url);
      assert.equal(isConnectionString(url), false, url);
      assert.equal(read(url), "invalid", url);
    }
  }
  // Decoded before matching, as the driver decodes it.
  assert.equal(parseConnectionString("postgres://u:p@localhost/postgres?sslmode=disable&h%6Fst=db.example.com"), null);
  // Other parameters, and the TLS ones, still parse.
  for (const good of [
    `postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=require`,
    `postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=verify-full&sslrootcert=/etc/ssl/supabase.crt`,
    `postgres://runout_server.ref:${SECRET}@${HOST}?sslrootcert=system`,
    `postgres://runout_server.ref:${SECRET}@${HOST}?application_name=runout&sslmode=require`,
    "postgres://runout_server@localhost:5432/postgres?sslmode=disable",
  ]) {
    assert.notEqual(parseConnectionString(good), null, good);
  }
  // A refused string never puts the password in the log.
  const warnings: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    assert.equal(storeFromEnv({ RUNOUT_DATABASE_URL: `postgres://runout_server.ref:${SECRET}@localhost:5432/postgres?sslmode=disable&host=db.example.com` }), null);
  } finally {
    console.warn = original;
  }
  assert.ok(!JSON.stringify(warnings).includes(SECRET));
  assert.throws(() => postgresStore(`postgres://runout_server.ref:${SECRET}@localhost:5432/postgres?sslmode=disable&host=db.example.com`), (e: unknown) => !String(e).includes(SECRET));
});

test("sslmode disable, allow or prefer is honoured only for this machine; elsewhere the URL is refused", () => {
  const ssl = (u: string) => {
    const read = connectionOptions(u);
    return read.ok ? read.options.ssl : read.reason;
  };
  for (const host of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST:5432", "127.0.0.1:5432,localhost:5433"]) {
    assert.equal(ssl(`postgres://runout_server@${host}/postgres?sslmode=disable`), false, host);
    assert.equal(ssl(`postgres://runout_server@${host}/postgres?sslmode=prefer`), "prefer", host);
    assert.equal(ssl(`postgres://runout_server@${host}/postgres`), "require", `${host}: still require by default`);
  }
  for (const mode of ["disable", "allow", "prefer"]) {
    assert.equal(ssl(`postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=${mode}`), "unencrypted", mode);
    assert.equal(ssl(`postgres://runout_server@127.0.0.1,db.example.com/postgres?sslmode=${mode}`), "unencrypted", `${mode}, one remote host`);
    assert.equal(ssl(`postgres://runout_server@127.0.0.2/postgres?sslmode=${mode}`), "unencrypted", `${mode}, only the listed local names count`);
  }
  assert.equal(ssl(`postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=bogus`), "invalid");
  assert.equal(ssl(`postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=`), "invalid");
  assert.equal(ssl(`postgres://:${SECRET}@${HOST}`), "invalid");
});

test("a remote URL that turns TLS off gives no store, and the value is never logged or thrown", () => {
  const warnings: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    // storeFromEnv warns once per process; earlier tests may already have used that, so check the decision and the store.
    assert.equal(storeFromEnv({ RUNOUT_DATABASE_URL: `postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=disable` }), null);
  } finally {
    console.warn = original;
  }
  assert.ok(!JSON.stringify(warnings).includes(SECRET));
  assert.throws(() => postgresStore(`postgres://runout_server.ref:${SECRET}@${HOST}?sslmode=disable`), (e: unknown) => !String(e).includes(SECRET));
});

test("reconnecting waits at most about a second", () => {
  assert.equal(reconnectBackoff(1, () => 1), 0.03);
  assert.equal(reconnectBackoff(3, () => 1), 0.27);
  assert.equal(reconnectBackoff(10, () => 1), 1);
  assert.equal(reconnectBackoff(10, () => 0), 0.5);
  for (let retries = 0; retries < 50; retries++) assert.ok(reconnectBackoff(retries) <= 1, String(retries));
});

/** A TCP server that answers like a Postgres without TLS and records the first message of each connection. */
async function plainServer() {
  const firsts: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("data", (data) => {
      // SSLRequest is length 8 and code 80877103; a StartupMessage carries protocol 3.0 (196608).
      const code = data.readInt32BE(4);
      firsts.push(code === 80877103 ? "ssl-request" : code === 196608 ? "startup" : String(code));
      if (code === 80877103) socket.write("N");
      else socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    firsts,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

test("on the wire: a URL without sslmode asks for TLS first, and a server without it is 503 unavailable, never plain text", async () => {
  const pg = await plainServer();
  try {
    const store = postgresStore(`postgres://runout_server:${SECRET}@127.0.0.1:${pg.port}/postgres`, { timeLimitMs: 3000 });
    await assert.rejects(store.withEventLocked("event001", async () => 1), (e: unknown) => e instanceof StoreUnavailable && e.code === "SSL_NOT_SUPPORTED");
    assert.equal(pg.firsts[0], "ssl-request");
    assert.ok(!pg.firsts.includes("startup"), "the login never went out in plain text");

    const local = postgresStore(`postgres://runout_server:${SECRET}@127.0.0.1:${pg.port}/postgres?sslmode=disable`, { timeLimitMs: 500 });
    await assert.rejects(local.withEventLocked("event001", async () => 1), (e: unknown) => e instanceof StoreUnavailable);
    assert.equal(pg.firsts.at(-1), "startup", "sslmode=disable on this machine goes straight to the login");
  } finally {
    await pg.close();
  }
});
