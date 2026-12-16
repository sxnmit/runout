// 0013_api_limits.sql and the store's counting (logic migration slice 3A):
// the table is the server's alone (row security on, no policy and no grant for
// anon or authenticated), the server role gets only what counting needs, the
// script is safe to run again, and the counting statement adds exactly, reads
// running blocks, and cleans up ended windows.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase, pgliteStore } from "../src/local.ts";
import type { Counter, LimitCheck } from "../src/store.ts";

const at = (iso: string) => new Date(iso);
const NOW = at("2026-12-14T21:37:30Z");

const minute = (bucket: string, start = "2026-12-14T21:37:00Z"): Counter => ({
  bucket,
  windowStart: at(start),
  windowEnd: new Date(at(start).getTime() + 60_000),
});

const check = (counters: Counter[], blocks: string[] = [], now = NOW, sweepBatch = 100): LimitCheck => ({
  counters,
  blocks,
  now,
  sweepBefore: new Date(now.getTime() - 3_600_000),
  sweepBatch,
});

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

const rows = async (db: PGlite) =>
  (await db.query<{ bucket: string; count: number }>("select bucket, count from public.api_limits order by bucket, window_start")).rows;

test("api_limits has row security on, no policy for anon or authenticated, and no grant to them", async () => {
  const db = await freshDatabase();
  const { rows: table } = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'public.api_limits'::regclass");
  assert.deepEqual(table, [{ relrowsecurity: true }]);
  const { rows: policies } = await db.query<{ policyname: string; roles: string[]; cmd: string }>(
    "select policyname, roles::text[] as roles, cmd from pg_policies where schemaname = 'public' and tablename = 'api_limits'",
  );
  assert.deepEqual(policies, [{ policyname: "server counts requests", roles: ["runout_server"], cmd: "ALL" }]);
  for (const role of ["anon", "authenticated"]) {
    const { rows: grants } = await db.query("select privilege_type from information_schema.role_table_grants where table_name = 'api_limits' and grantee = $1", [role]);
    assert.deepEqual(grants, [], `${role} holds no grant`);
  }
  await db.close();
});

test("anon and authenticated can neither read nor write the counters", async () => {
  const db = await freshDatabase();
  await pgliteStore(db).limit(check([minute("save:event001")]));
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await refuses(() => db.query("select * from public.api_limits"), /permission denied/);
    await refuses(() => db.query("insert into public.api_limits (bucket, window_start, window_end) values ('x', now(), now() + interval '1 minute')"), /permission denied/);
    await refuses(() => db.query("update public.api_limits set count = 0"), /permission denied/);
    await refuses(() => db.query("delete from public.api_limits"), /permission denied/);
    await db.exec("reset role");
    await refuses(() => pgliteStore(db, role as "anon" | "authenticated").limit(check([minute("save:event001")])), /permission denied/);
  }
  assert.deepEqual(await rows(db), [{ bucket: "save:event001", count: 1 }]);
  await db.close();
});

test("runout_server adds to a count and deletes ended rows, but never renames a bucket or moves a window", async () => {
  const db = await freshDatabase();
  await pgliteStore(db).limit(check([minute("save:event001")]));
  await db.exec("set role runout_server");
  await refuses(() => db.query("update public.api_limits set bucket = 'save:other'"), /permission denied/);
  await refuses(() => db.query("update public.api_limits set window_start = now()"), /permission denied/);
  await refuses(() => db.query("update public.api_limits set window_end = now()"), /permission denied/);
  await refuses(() => db.query("truncate public.api_limits"), /permission denied/);
  // The constraints refuse a bad row even from the server.
  await refuses(() => db.query("insert into public.api_limits (bucket, window_start, window_end, count) values ('x', now(), now() + interval '1 minute', 0)"), /check constraint/);
  await refuses(() => db.query("insert into public.api_limits (bucket, window_start, window_end) values ('x', now(), now())"), /check constraint/);
  await refuses(() => db.query("insert into public.api_limits (bucket, window_start, window_end) values ('', now(), now() + interval '1 minute')"), /check constraint/);
  const deleted = await db.query("delete from public.api_limits where bucket = 'save:event001'");
  assert.equal(deleted.affectedRows, 1);
  await db.exec("reset role");
  await db.close();
});

test("running the scripts again keeps the counters and the grants as they were", async () => {
  const db = await freshDatabase();
  await pgliteStore(db).limit(check([minute("save:event001")]));
  await db.exec(MIGRATION);
  await db.exec(MIGRATION);
  assert.deepEqual(await rows(db), [{ bucket: "save:event001", count: 1 }]);
  assert.deepEqual((await pgliteStore(db).limit(check([minute("save:event001")]))).counts, [2]);
  await db.close();
});

test("a check adds one to each counter, in order, and keeps windows apart", async () => {
  const db = await freshDatabase();
  const store = pgliteStore(db);
  const counters = [minute("save:a"), minute("create-hour:c", "2026-12-14T21:00:00Z"), minute("create-day:c", "2026-12-14T00:00:00Z")];
  assert.deepEqual((await store.limit(check(counters))).counts, [1, 1, 1]);
  assert.deepEqual((await store.limit(check(counters))).counts, [2, 2, 2]);
  assert.deepEqual((await store.limit(check([counters[2], counters[0]]))).counts, [3, 3]);
  assert.deepEqual((await store.limit(check([minute("save:a", "2026-12-14T21:38:00Z")]))).counts, [1], "the next minute starts again");
  assert.deepEqual((await store.limit(check([]))).counts, []);
  await refuses(() => store.limit(check([counters[0], counters[0]])), /counted twice/);
  await db.close();
});

test("a check reads the latest block still running among the buckets it names, and only those", async () => {
  const db = await freshDatabase();
  const store = pgliteStore(db);
  const block = (bucket: string, from: string, minutes: number): Counter => ({ bucket, windowStart: at(from), windowEnd: new Date(at(from).getTime() + minutes * 60_000) });
  await store.limit(check([block("key-block:a:c", "2026-12-14T21:30:00Z", 5)]));
  assert.equal((await store.limit(check([], ["key-block:a:c"]))).blockedUntil, null, "ended at 21:35");
  await store.limit(check([block("key-block:a:c", "2026-12-14T21:36:00Z", 5)]));
  await store.limit(check([block("key-block:a:c", "2026-12-14T21:37:00Z", 5)]));
  await store.limit(check([block("key-block:b:c", "2026-12-14T21:37:00Z", 50)]));
  assert.deepEqual((await store.limit(check([], ["key-block:a:c"]))).blockedUntil, at("2026-12-14T21:42:00Z"));
  assert.deepEqual((await store.limit(check([], ["key-block:a:c", "key-block:b:c"]))).blockedUntil, at("2026-12-14T22:27:00Z"));
  assert.equal((await store.limit(check([], ["key-block:z:c"]))).blockedUntil, null);
  assert.equal((await store.limit(check([], ["key-block:a:c"], at("2026-12-14T21:42:00Z")))).blockedUntil, null, "a block ends at its end");
  await db.close();
});

test("a check deletes rows an hour past their window's end, a batch at a time, and nothing newer", async () => {
  const db = await freshDatabase();
  const store = pgliteStore(db);
  // A batch of 0 deletes nothing, so the rows can be set up first.
  for (let i = 0; i < 5; i++) await store.limit(check([minute(`old:${i}`, "2026-12-14T20:30:00Z")], [], NOW, 0));
  await store.limit(check([minute("recent", "2026-12-14T20:40:00Z")], [], NOW, 0));
  assert.equal((await rows(db)).length, 6);
  await store.limit(check([], [], NOW, 3));
  assert.equal((await rows(db)).filter((r) => r.bucket.startsWith("old:")).length, 2, "three of five ended rows went");
  await store.limit(check([], [], NOW, 3));
  assert.deepEqual((await rows(db)).map((r) => r.bucket), ["recent"], "the row that ended 56 minutes ago stays");
  await db.close();
});

test("counting inside a save's transaction is rolled back with it", async () => {
  const db = await freshDatabase();
  const store = pgliteStore(db);
  const counter = minute("create-hour:c", "2026-12-14T21:00:00Z");
  await assert.rejects(
    store.withEventLocked("event001", async (_row, write) => {
      assert.deepEqual(await write.count([counter]), [1]);
      throw new Error("refused after counting");
    }),
    /refused after counting/,
  );
  assert.deepEqual(await rows(db), []);
  assert.deepEqual(await store.withEventLocked("event001", (_row, write) => write.count([counter])), [1]);
  await db.close();
});

test("100 checks on one bucket at once lose no update: the counts are exactly 1 to 100", async () => {
  const db = await freshDatabase();
  const store = pgliteStore(db);
  const results = await Promise.all(Array.from({ length: 100 }, () => store.limit(check([minute("save:busy")]))));
  assert.deepEqual(
    results.map((r) => r.counts[0]).sort((a, b) => a - b),
    Array.from({ length: 100 }, (_, i) => i + 1),
  );
  assert.deepEqual(await rows(db), [{ bucket: "save:busy", count: 100 }]);
  await db.close();
});
