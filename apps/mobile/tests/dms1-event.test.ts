// DMS1 test-first (tests/dms1-contract.md): the Apply core every director tab uses
// (lib/director/event-core.ts). Acceptance 1 (unsent saves go on open), 3, 4 (undo across devices).
import test from "node:test";
import assert from "node:assert/strict";
import { DELETED_NOTE } from "@runout/domain/director/save-state";
import { addPlayer, type Tournament } from "@runout/domain/engine";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorKey, fakeServer, lives, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

const names = (t: Tournament | undefined) => t?.players.map((p) => p.name);

async function setup(players = ["Ann"]) {
  const fake = fakeServer();
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  const key = directorKey();
  const t = lives("Thursday Lives", players);
  fake.seed(t, key, 1);
  await store.save({ t, key, undo: [], rev: 1, unsent: false });
  const event = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
  return { fake, store, sync, key, t, event, newSaveId };
}

const add = (name: string) => (t: Tournament) => addPlayer(t, { name, rating: 500 }, seeded(name.length));

test("A1: opening an event with an unsent change sends it", async () => {
  const s = await setup();
  await s.store.save({ t: add("Bo")(s.t), key: s.key, undo: [s.t], rev: 1, unsent: true, saveId: "save-id-open", synced: { t: s.t, undo: 0 } });
  const opened = await s.event.open();
  assert.ok(opened);
  assert.deepEqual(s.fake.saves().map((c) => c.saveId), ["save-id-open"]);
  assert.equal(s.sync.state(s.t.id).status, "saved");
});

test("an event that isn't on this phone opens as null and sends nothing", async () => {
  const s = await setup();
  const other = createEventController<Tournament>({ id: "nothere01", store: s.store, sync: s.sync, newSaveId: s.newSaveId });
  assert.equal(await other.open(), null);
  assert.equal(s.fake.calls.length, 0);
});

test("apply runs the engine function, keeps it on the phone and saves it", async () => {
  const s = await setup();
  await s.event.open();
  assert.deepEqual(await s.event.apply(add("Bo")), { ok: true });
  assert.deepEqual(names(s.event.current()?.t), ["Ann", "Bo"]);
  assert.deepEqual(names((await s.store.load<Tournament>(s.t.id))?.t), ["Ann", "Bo"]);
  assert.equal(s.fake.writes.length, 1);
  assert.equal(s.event.canUndo(), true);
});

test("an engine refusal answers the engine's own words and changes nothing", async () => {
  const s = await setup();
  await s.event.open();
  const result = await s.event.apply((t) => addPlayer(t, { name: "   " }));
  assert.deepEqual(result, { ok: false, message: "Player needs a name" });
  assert.deepEqual(names(s.event.current()?.t), ["Ann"]);
  assert.equal(s.fake.saves().length, 0);
  assert.equal(s.event.canUndo(), false);
});

test("a function that returns the same copy is no change: nothing is stored or sent", async () => {
  const s = await setup();
  await s.event.open();
  assert.deepEqual(await s.event.apply((t) => t), { ok: true });
  assert.equal(s.fake.saves().length, 0);
  assert.equal(s.event.canUndo(), false);
});

test("A4: undo on the phone takes back the last change from either device", async () => {
  const s = await setup();
  await s.event.open();
  await s.event.apply(add("Bo"));
  // The laptop adds Cy.
  const server = s.fake.rows.get(s.t.id)?.event as Tournament;
  s.fake.laptopSaves(add("Cy")(server));
  await s.event.refresh();
  assert.deepEqual(names(s.event.current()?.t), ["Ann", "Bo", "Cy"]);
  // First Undo takes back the laptop's Cy, the second the phone's Bo; both save.
  assert.equal(await s.event.undo(), true);
  assert.deepEqual(names(s.event.current()?.t), ["Ann", "Bo"]);
  assert.equal(await s.event.undo(), true);
  assert.deepEqual(names(s.event.current()?.t), ["Ann"]);
  assert.deepEqual(names(s.fake.rows.get(s.t.id)?.event as Tournament), ["Ann"]);
  assert.equal(s.fake.rows.get(s.t.id)?.rev, 5);
  assert.equal(await s.event.undo(), false);
});

test("A3: while the event is deleted, apply is refused with DELETED_NOTE", async () => {
  const s = await setup();
  await s.event.open();
  s.fake.delete(s.t.id);
  await s.event.apply(add("Bo"));
  assert.deepEqual(await s.event.apply(add("Cy")), { ok: false, message: DELETED_NOTE });
});
