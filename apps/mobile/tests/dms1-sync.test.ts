// DMS1 test-first (tests/dms1-contract.md): every director save goes through lib/director/sync.ts.
// Acceptance 1 (offline, survives a restart, one Idempotency-Key), 2 (lost reply), 3 (refusals
// stop and show the server's words), 4 (a laptop's change shows within one poll).
import test from "node:test";
import assert from "node:assert/strict";
import type { ServerSave } from "@runout/api/client";
import { CONFLICT, DELETED_NOTE, KEPT, nextChange, type SaveAnswer, type SaveState, type Saved } from "@runout/domain/director/save-state";
import { addPlayer, type Tournament } from "@runout/domain/engine";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { WRONG_KEY, directorKey, fakeServer, lives, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

// The domain's answer type is the client's, so the phone maps every outcome the route has.
const sameShape: SaveAnswer = null as unknown as ServerSave;
void sameShape;

/** A phone: its storage, store and sync, over one fake server. `fresh()` is the same phone after the app was killed. */
function phone(fake = fakeServer()) {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const newSaveId = saveIds();
  const make = () => {
    const store = createDirectorStore({ copies, keys });
    return { store, sync: createDirectorSync({ store, server: fake.server, newSaveId }) };
  };
  return { fake, copies, keys, newSaveId, ...make(), fresh: make };
}

/** An event the server holds at rev 1, on this phone too. */
async function running(p: ReturnType<typeof phone>, players = ["Ann", "Bo"]) {
  const key = directorKey();
  const t = lives("Thursday Lives", players);
  p.fake.seed(t, key, 1);
  await p.store.save({ t, key, undo: [], rev: 1, unsent: false });
  return { t, key };
}

/** The director adds a player on the phone: the copy as apply() leaves it before sending. */
async function change(p: ReturnType<typeof phone>, id: string, name: string) {
  const held = (await p.store.load<Tournament>(id)) as Saved<Tournament>;
  const next = nextChange(held, addPlayer(held.t, { name, rating: 500 }, seeded(name.length)), p.newSaveId());
  await p.store.save(next);
  return next;
}

test("A1: offline, the change is 'Saved offline', kept on the phone, and saved with one Idempotency-Key once back, after a restart", async () => {
  const p = phone();
  const { t } = await running(p);
  p.fake.state.mode = "down";
  const made = await change(p, t.id, "Cy");
  const offline = await p.sync.send(t.id);
  assert.equal(offline.status, "offline");
  assert.equal(p.sync.state(t.id).status, "offline");
  assert.equal((await p.store.load(t.id))?.unsent, true);

  // The app is killed and opened again with the connection back.
  p.fake.state.mode = "up";
  const after = p.fresh();
  await after.sync.flushAll();
  assert.deepEqual(after.sync.state(t.id), { status: "saved", message: null } satisfies SaveState);
  const copy = await after.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.rev, copy?.unsent], [2, false]);
  const ids = new Set(p.fake.saves().map((c) => c.saveId));
  assert.deepEqual([...ids], [made.saveId], "every try carried the change's own save id");
  assert.equal(p.fake.writes.filter((w) => w.saveId === made.saveId).length, 1, "the server stored it once");
});

test("A1: one save at a time per event, however many sends are asked for", async () => {
  const p = phone();
  const { t } = await running(p);
  await change(p, t.id, "Cy");
  await Promise.all([p.sync.send(t.id), p.sync.send(t.id), p.sync.send(t.id)]);
  assert.equal(p.fake.state.maxInFlight, 1);
  assert.equal(p.fake.writes.length, 1);
  assert.equal(p.sync.state(t.id).status, "saved");
});

test("A1: the chip goes Saving then Saved, and subscribers hear both", async () => {
  const p = phone();
  const { t } = await running(p);
  await change(p, t.id, "Cy");
  const heard: string[] = [];
  const stop = p.sync.subscribe((id, s) => id === t.id && heard.push(s.status));
  await p.sync.send(t.id);
  stop();
  assert.deepEqual(heard, ["saving", "saved"]);
});

test("A2: a save whose reply was lost is sent again with the same key and the server answers it once", async () => {
  const p = phone();
  const { t } = await running(p);
  const made = await change(p, t.id, "Cy");
  p.fake.state.loseNextReplies = 1;
  assert.equal((await p.sync.send(t.id)).status, "offline");
  assert.equal((await p.sync.send(t.id)).status, "saved");
  const saves = p.fake.saves();
  assert.deepEqual(saves.map((c) => [c.saveId, c.baseRev]), [
    [made.saveId, 1],
    [made.saveId, 1],
  ]);
  assert.equal(p.fake.writes.length, 1);
  assert.equal((await p.store.load(t.id))?.rev, 2);
});

test("A2: a change made after a lost reply never reads as another device's change", async () => {
  const p = phone();
  const { t } = await running(p);
  const first = await change(p, t.id, "Cy");
  p.fake.state.loseNextReplies = 1;
  await p.sync.send(t.id);
  const second = await change(p, t.id, "Di");
  const end = await p.sync.send(t.id);
  // Sends may take more than one call to settle; flushAll finishes what is left.
  await p.sync.flushAll();
  assert.equal(p.sync.state(t.id).status, "saved", `ended ${end.status}`);
  const order = p.fake.saves().map((c) => c.saveId);
  assert.ok(order.indexOf(second.saveId) > order.lastIndexOf(first.saveId), "the earlier save goes again first");
  const copy = await p.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.rev, copy?.unsent], [3, false]);
  assert.deepEqual(
    (p.fake.rows.get(t.id)?.event as Tournament).players.map((x) => x.name),
    ["Ann", "Bo", "Cy", "Di"],
  );
});

test("A3: a wrong key stops retrying, shows the server's own words, and keeps the change on the phone", async () => {
  const p = phone();
  const { t } = await running(p);
  // This phone holds a key the server doesn't take.
  const held = (await p.store.load<Tournament>(t.id)) as Saved<Tournament>;
  await p.store.save({ ...held, key: directorKey() });
  await change(p, t.id, "Cy");
  const refused = await p.sync.send(t.id);
  assert.equal(refused.status, "refused");
  assert.ok(refused.message?.startsWith(WRONG_KEY), refused.message ?? "");
  assert.ok(refused.message?.includes(KEPT));
  const before = p.fake.saves().length;
  await p.sync.send(t.id);
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, before, "no retry until the next change");
  const copy = await p.store.load<Tournament>(t.id);
  assert.equal(copy?.unsent, true, "nothing is silently dropped");
  assert.ok(copy?.t.players.some((x) => x.name === "Cy"));
  // The next change has a new save id, so it is sent.
  await change(p, t.id, "Di");
  await p.sync.send(t.id);
  assert.equal(p.fake.saves().length, before + 1);
});

test("A3: an invalid save shows the server's message as is", async () => {
  const p = phone();
  const { t } = await running(p);
  await change(p, t.id, "Cy");
  p.fake.state.refuseNext = { code: "invalid", message: "This app sent a save the server can't read. Nothing was saved." };
  const refused = await p.sync.send(t.id);
  assert.equal(refused.status, "refused");
  assert.ok(refused.message?.startsWith("This app sent a save the server can't read. Nothing was saved."));
});

test("A3: a deleted event stops for good with DELETED_NOTE; the copy stays until the director removes it", async () => {
  const p = phone();
  const { t } = await running(p);
  await change(p, t.id, "Cy");
  p.fake.delete(t.id);
  assert.deepEqual(await p.sync.send(t.id), { status: "deleted", message: DELETED_NOTE } satisfies SaveState);
  const before = p.fake.saves().length;
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, before);
  assert.ok(await p.store.load(t.id));
});

test("A3: stale: another device saved first; the phone takes its copy and says so with CONFLICT", async () => {
  const p = phone();
  const { t } = await running(p);
  const laptop = addPlayer(t, { name: "Zed", rating: 500 }, seeded(4));
  p.fake.laptopSaves(laptop);
  await change(p, t.id, "Cy");
  const end = await p.sync.send(t.id);
  assert.deepEqual(end, { status: "stale", message: CONFLICT } satisfies SaveState);
  const copy = await p.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.rev, copy?.unsent], [2, false]);
  assert.deepEqual(copy?.t.players.map((x) => x.name), ["Ann", "Bo", "Zed"]);
});

test("A1: use-legacy (no route here) keeps the copy and tries again later; the phone has no other save path", async () => {
  const p = phone();
  const { t } = await running(p);
  await change(p, t.id, "Cy");
  const server = { ...p.fake.server, save: async () => ({ status: "use-legacy" }) as ServerSave };
  const sync = createDirectorSync({ store: p.store, server, newSaveId: p.newSaveId });
  assert.equal((await sync.send(t.id)).status, "offline");
  assert.equal((await p.store.load(t.id))?.unsent, true);
});

test("A1: flushAll sends every unsent event, oldest change first, and stops at the first offline", async () => {
  const p = phone();
  const a = await running(p, ["Ann"]);
  const bEvent = lives("Second", ["Bo"], 23);
  const bKey = directorKey();
  p.fake.seed(bEvent, bKey, 1);
  await p.store.save({ t: { ...bEvent, updatedAt: 1 }, key: bKey, undo: [], rev: 1, unsent: true, saveId: "save-id-old1", synced: { t: bEvent, undo: 0 } });
  await change(p, a.t.id, "Cy");
  await p.sync.flushAll();
  assert.deepEqual(p.fake.saves().map((c) => c.id), [bEvent.id, a.t.id]);

  const q = phone();
  const c = await running(q, ["Ann"]);
  await change(q, c.t.id, "Cy");
  const dEvent = lives("Fourth", ["Bo"], 29);
  const dKey = directorKey();
  q.fake.seed(dEvent, dKey, 1);
  await q.store.save({ t: { ...dEvent, updatedAt: 1 }, key: dKey, undo: [], rev: 1, unsent: true, saveId: "save-id-old2", synced: { t: dEvent, undo: 0 } });
  q.fake.state.mode = "down";
  await q.sync.flushAll();
  assert.equal(q.fake.saves().length, 1, "no point asking again while offline");
});

test("A4: a change on the laptop shows on the phone within one poll", async () => {
  const p = phone();
  const { t } = await running(p);
  assert.equal(await p.sync.check(t.id), "same");
  p.fake.laptopSaves(addPlayer(t, { name: "Zed", rating: 500 }, seeded(4)));
  assert.equal(await p.sync.check(t.id), "updated");
  const copy = await p.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.rev, copy?.t.players.map((x) => x.name)], [2, ["Ann", "Bo", "Zed"]]);
  // The laptop's change is one more step the phone can undo (adopt).
  assert.deepEqual(copy?.undo.at(-1)?.players.map((x) => x.name), ["Ann", "Bo"]);
});

test("A4: a poll while offline keeps the copy as it is; a poll with an unsent change sends it", async () => {
  const p = phone();
  const { t } = await running(p);
  p.fake.state.mode = "down";
  assert.equal(await p.sync.check(t.id), "offline");
  assert.equal((await p.store.load(t.id))?.rev, 1);
  p.fake.state.mode = "up";
  await change(p, t.id, "Cy");
  await p.sync.check(t.id);
  assert.equal(p.fake.writes.length, 1);
  assert.equal(p.sync.state(t.id).status, "saved");
});
