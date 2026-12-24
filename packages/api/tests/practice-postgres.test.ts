// Every practice store call on real Postgres 16, through the deployed server's connection
// (every parameter sent as text). PGlite accepts Postgres arrays, so it cannot catch a list
// sent as an array literal; this test can (Backend QA on #296: session reads broke with
// "malformed array literal").
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job and the local gate set it).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres store test";
const U1 = "0a000000-0000-4000-8000-0000000000d1";
const U2 = "0a000000-0000-4000-8000-0000000000d2";
let cluster: Cluster;
before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("pr");
  cluster.psqlFile("pr", supabaseLike(`alter role runout_server login; insert into auth.users (id) values ('${U1}'), ('${U2}');`));
});
after(() => cluster?.stop());

test("practice store on real Postgres", { skip }, async () => {
  const { dir, port } = cluster;
  const p = postgresStore({ host: dir, port, user: "runout_server", database: "pr" }).practice!;
  const w = { name: "Stop shot", setup: "cue ball 1 diamond", goal: "stop dead", skill: "cue-ball", level: "starter", scoreKind: "count", outOf: 10 } as never;
  const d = await p.withOwner(U1, async (x) => {
    assert.equal(await x.countDrills(), 0);
    const made = await x.addDrill(w);
    assert.equal((await x.drill(made.id))?.name, "Stop shot");
    assert.deepEqual(await x.drillNames(), ["Stop shot"]);
    assert.equal((await x.updateDrill(made.id, { ...(w as object), name: "Stop shot 2" } as never))?.name, "Stop shot 2");
    const shared = await x.setShare(made.id, "abcdefghijklmnopqrstuvwxyz012345");
    assert.ok(shared);
    return made;
  });
  assert.equal((await p.readShared("abcdefghijklmnopqrstuvwxyz012345"))?.id, d.id);
  assert.equal((await p.listDrills(U1)).length, 1);
  assert.equal((await p.listDrills(U2)).length, 0);
  const s = await p.withOwner(U1, async (x) => {
    assert.equal(await x.countSessions(), 0);
    const made = await x.addSession({ practisedOn: "2026-12-17", notes: "ok", scores: [{ drillId: `custom:${d.id}`, drillName: "Stop shot 2", scoreKind: "count", outOf: 10, value: 7, source: "manual" }, { drillId: "builtin:ghost-9", drillName: "Ghost", scoreKind: "count", outOf: 9, value: 3, source: "manual" }] } as never);
    assert.equal(await x.hasSession(made.id), true);
    const again = await x.replaceSession(made.id, { practisedOn: "2026-12-16", notes: "redo", scores: [{ drillId: `custom:${d.id}`, drillName: "Stop shot 2", scoreKind: "count", outOf: 10, value: 8, source: "manual" }] } as never);
    assert.equal(again?.scores.length, 1);
    return made;
  });
  assert.equal((await p.session(U1, s.id))?.notes, "redo");
  assert.equal(await p.session(U2, s.id), null);
  assert.equal((await p.listSessions(U1, 10)).length, 1);
  assert.equal((await p.scores(U1)).length, 1);
  await p.withOwner(U1, async (x) => {
    assert.equal(await x.deleteDrill(d.id), true);
    assert.equal(await x.setShare(d.id, null), null);
    assert.equal(await x.deleteSession(s.id), true);
    await x.addSession({ practisedOn: "2026-12-15", notes: "", scores: [] } as never);
    assert.deepEqual(await x.forget(), { drills: 0, sessions: 1 });
  });
});
