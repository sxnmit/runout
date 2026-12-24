// Issue #293, migration 0160_practice.sql: drills, practice sessions and
// scores on PGlite. Who can reach the rows, that every store statement is
// scoped to one player, and that a deleted account leaves nothing behind.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { BLOCK_STARTS, freshDatabase, migrationOrder, pgliteStore } from "../src/local.ts";
import type { DrillWrite, ScoreRow } from "../src/practice.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";

async function db() {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}')`);
  return pg;
}

const ladder: DrillWrite = { name: "Ladder", setup: "Ten balls in a line.", goal: "", skill: "potting", level: "club", scoreKind: "count", outOf: 10 };
const builtIn: ScoreRow = { drillId: "builtin:rail-lag", drillName: "Rail lag", scoreKind: "points", outOf: 30, value: 21, source: "manual" };

async function as(pg: PGlite, role: "anon" | "authenticated", user = "") {
  await pg.exec("reset role");
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await pg.exec(`set role ${role}`);
}

test("the browser's roles can't read or change practice rows; the server role can", async () => {
  const pg = await db();
  const store = pgliteStore(pg);
  const drill = await store.practice!.withOwner(ANN, (w) => w.addDrill(ladder));
  for (const role of ["anon", "authenticated"] as const) {
    await as(pg, role, ANN);
    for (const sql of [
      "select * from practice.drills",
      "select * from practice.sessions",
      "select * from practice.scores",
      `delete from practice.drills where id = '${drill.id}'`,
      `insert into practice.sessions (owner_id, practised_on) values ('${ANN}', '2026-12-17')`,
    ]) {
      await assert.rejects(pg.query(sql), /permission denied/, `${role}: ${sql}`);
    }
  }
  await pg.exec("reset role");
  assert.equal((await store.practice!.listDrills(ANN)).length, 1);
  await pg.close();
});

test("drills: add, list, edit, share, delete, all scoped to the owner", async () => {
  const pg = await db();
  const practice = pgliteStore(pg).practice!;
  const drill = await practice.withOwner(ANN, (w) => w.addDrill(ladder));
  assert.equal(drill.name, "Ladder");
  assert.equal(drill.shareToken, null);
  assert.deepEqual(await practice.listDrills(BOB), [], "Bob sees none of Ann's");
  assert.equal(await practice.withOwner(BOB, (w) => w.drill(drill.id)), null);
  assert.equal(await practice.withOwner(BOB, (w) => w.updateDrill(drill.id, { ...ladder, name: "Mine now" })), null, "Bob can't edit it");
  assert.equal(await practice.withOwner(BOB, (w) => w.setShare(drill.id, "b".repeat(32))), null, "nor share it");
  assert.equal(await practice.withOwner(BOB, (w) => w.deleteDrill(drill.id)), false, "nor delete it");

  const edited = await practice.withOwner(ANN, (w) => w.updateDrill(drill.id, { ...ladder, name: "Long ladder", scoreKind: "time", outOf: null }));
  assert.equal(edited?.name, "Long ladder");
  assert.equal(edited?.outOf, null);
  assert.ok(edited!.updatedAt >= drill.updatedAt);

  const token = "a".repeat(32);
  assert.equal((await practice.withOwner(ANN, (w) => w.setShare(drill.id, token)))?.shareToken, token);
  assert.equal((await practice.readShared(token))?.id, drill.id);
  await practice.withOwner(ANN, (w) => w.setShare(drill.id, null));
  assert.equal(await practice.readShared(token), null, "sharing off ends the link");

  assert.equal(await practice.withOwner(ANN, (w) => w.countDrills()), 1);
  assert.deepEqual(await practice.withOwner(ANN, (w) => w.drillNames()), ["Long ladder"]);
  assert.equal(await practice.withOwner(ANN, (w) => w.deleteDrill(drill.id)), true);
  assert.deepEqual(await practice.listDrills(ANN), []);
  await pg.close();
});

test("the database refuses rows the rules never write", async () => {
  const pg = await db();
  const practice = pgliteStore(pg).practice!;
  await assert.rejects(practice.withOwner(ANN, (w) => w.addDrill({ ...ladder, scoreKind: "time", outOf: 10 })), /check/);
  await assert.rejects(practice.withOwner(ANN, (w) => w.addDrill({ ...ladder, outOf: null })), /check/);
  await assert.rejects(practice.withOwner(ANN, (w) => w.addDrill({ ...ladder, skill: "9-ball" })), /check/);
  await assert.rejects(practice.withOwner(ANN, (w) => w.addDrill({ ...ladder, name: "" })), /check/);
  const drill = await practice.withOwner(ANN, (w) => w.addDrill(ladder));
  await assert.rejects(practice.withOwner(ANN, (w) => w.setShare(drill.id, "short")), /check/);
  await assert.rejects(practice.withOwner(ANN, (w) => w.addSession({ practisedOn: "2026-12-17", notes: "", scores: [{ ...builtIn, value: 31 }] })), /check/, "more than the top");
  await assert.rejects(practice.withOwner(ANN, (w) => w.addSession({ practisedOn: "1999-01-01", notes: "", scores: [builtIn] })), /check/);
  assert.deepEqual(await practice.listSessions(ANN, 10), [], "a refused session leaves nothing");
  await pg.close();
});

test("sessions: add, read, replace, delete, and scores keep their order and their drill's name", async () => {
  const pg = await db();
  const practice = pgliteStore(pg).practice!;
  const drill = await practice.withOwner(ANN, (w) => w.addDrill(ladder));
  const own: ScoreRow = { drillId: `custom:${drill.id}`, drillName: "Ladder", scoreKind: "count", outOf: 10, value: 7, source: "manual" };
  const added = await practice.withOwner(ANN, (w) => w.addSession({ practisedOn: "2026-12-16", notes: "warm-up", scores: [own, builtIn] }));
  assert.equal(added.practisedOn, "2026-12-16");
  assert.deepEqual(added.scores, [own, builtIn]);
  assert.deepEqual(await practice.session(ANN, added.id), added);
  assert.equal(await practice.session(BOB, added.id), null, "Bob can't read Ann's session");
  assert.equal(await practice.withOwner(BOB, (w) => w.replaceSession(added.id, { practisedOn: "2026-12-16", notes: "", scores: [builtIn] })), null);
  assert.equal(await practice.withOwner(BOB, (w) => w.deleteSession(added.id)), false);

  const second = await practice.withOwner(ANN, (w) => w.addSession({ practisedOn: "2026-12-17", notes: "", scores: [{ ...own, value: 9 }] }));
  assert.deepEqual((await practice.listSessions(ANN, 10)).map((s) => s.id), [second.id, added.id], "newest day first");
  assert.deepEqual((await practice.listSessions(ANN, 1)).map((s) => s.id), [second.id]);

  const replaced = await practice.withOwner(ANN, (w) => w.replaceSession(added.id, { practisedOn: "2026-12-15", notes: "", scores: [{ ...builtIn, value: 25.5 }] }));
  assert.deepEqual(replaced?.scores, [{ ...builtIn, value: 25.5 }]);
  assert.equal(replaced?.practisedOn, "2026-12-15");

  const scores = await practice.scores(ANN);
  assert.deepEqual(scores.map((s) => [s.practisedOn, s.drillId, s.value]), [["2026-12-15", "builtin:rail-lag", 25.5], ["2026-12-17", `custom:${drill.id}`, 9]]);
  assert.deepEqual(await practice.scores(BOB), []);

  // Deleting the drill keeps its scores, under its name.
  await practice.withOwner(ANN, (w) => w.deleteDrill(drill.id));
  const after = await practice.session(ANN, second.id);
  assert.deepEqual(after?.scores[0], { ...own, value: 9, drillId: "deleted" });

  assert.equal(await practice.withOwner(ANN, (w) => w.deleteSession(second.id)), true);
  assert.equal(await practice.session(ANN, second.id), null);
  assert.equal(await practice.withOwner(ANN, (w) => w.countSessions()), 1);
  await pg.close();
});

test("a score can't point at another player's drill: it is kept as deleted", async () => {
  const pg = await db();
  const practice = pgliteStore(pg).practice!;
  const bobs = await practice.withOwner(BOB, (w) => w.addDrill(ladder));
  const s = await practice.withOwner(ANN, (w) => w.addSession({ practisedOn: "2026-12-17", notes: "", scores: [{ drillId: `custom:${bobs.id}`, drillName: "Ladder", scoreKind: "count", outOf: 10, value: 1, source: "manual" }] }));
  assert.equal(s.scores[0].drillId, "deleted");
  await pg.close();
});

test("forget, and deleting the account, remove every practice row of that player only", async () => {
  const pg = await db();
  const practice = pgliteStore(pg).practice!;
  for (const owner of [ANN, BOB]) {
    const d = await practice.withOwner(owner, (w) => w.addDrill(ladder));
    await practice.withOwner(owner, (w) => w.setShare(d.id, (owner === ANN ? "a" : "b").repeat(32)));
    await practice.withOwner(owner, (w) => w.addSession({ practisedOn: "2026-12-17", notes: "", scores: [builtIn, { ...builtIn, drillId: `custom:${d.id}`, scoreKind: "count", outOf: 10, value: 3 }] }));
  }
  assert.deepEqual(await practice.withOwner(ANN, (w) => w.forget()), { drills: 1, sessions: 1 });
  const count = async (owner: string) =>
    (await pg.query<{ n: number }>(`select (select count(*) from practice.drills where owner_id = $1) + (select count(*) from practice.sessions where owner_id = $1) + (select count(*) from practice.scores where owner_id = $1) as n`, [owner])).rows[0].n;
  assert.equal(Number(await count(ANN)), 0);
  assert.equal(Number(await count(BOB)), 4, "1 drill, 1 session, 2 scores");
  assert.equal(await practice.readShared("a".repeat(32)), null);

  await pg.query(`delete from auth.users where id = '${BOB}'`);
  assert.equal(Number(await count(BOB)), 0, "account deletion cascades");
  assert.equal(await practice.readShared("b".repeat(32)), null);
  await pg.close();
});

test("migration order: an area's block may follow any earlier number; inside a block there are no gaps", () => {
  const dev = ["0001_a.sql", "0002_a.sql", "0003_a.sql", "0004_a.sql", "0005_a.sql", "0006_a.sql", "0011_a.sql", "0012_a.sql", "0013_a.sql", "0014_a.sql", "0016_a.sql", "0017_a.sql", "0018_a.sql"];
  assert.deepEqual(BLOCK_STARTS, [100, 120, 140, 160, 180, 190, 200, 221]);
  assert.deepEqual(migrationOrder([...dev, "0160_practice.sql"]).at(-1), "0160_practice.sql");
  assert.deepEqual(migrationOrder([...dev, "0160_a.sql", "0161_b.sql", "0100_c.sql"]).slice(-3), ["0100_c.sql", "0160_a.sql", "0161_b.sql"]);
  assert.throws(() => migrationOrder([...dev, "0160_a.sql", "0162_b.sql"]), /0161 is missing/);
  assert.throws(() => migrationOrder([...dev, "0161_a.sql"]), /0160 is missing/, "only a block's first number may jump");
  assert.throws(() => migrationOrder([...dev, "0019_a.sql", "0021_b.sql"]), /0020 is missing/, "gaps outside blocks are still refused");
});
