// DMS1 test-first (tests/dms1-contract.md): events on this phone, kept across a restart, with
// the director key only in the secure store (acceptance 1, 5, 6; credentials rule).
import test from "node:test";
import assert from "node:assert/strict";
import { UNDO_DEPTH, type Saved } from "@runout/domain/director/save-state";
import type { Tournament } from "@runout/domain/engine";
import { INDEX_NAME, copyName, createDirectorStore, keyName } from "../lib/director/store.ts";
import { directorKey, everything, lives, memCopyStore, memKeyStore } from "./dms1-fakes.ts";

const copyOf = (t: Tournament, key: string, extra: Partial<Saved<Tournament>> = {}): Saved<Tournament> => ({ t, key, undo: [], rev: 0, ...extra });

test("A1: a stored copy is there again for a new store over the same storage (the app was killed)", async () => {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const key = directorKey();
  const t = lives("Thursday Lives", ["Ann", "Bo"]);
  const saved = copyOf(t, key, { unsent: true, saveId: "save-id-0001", synced: { t, undo: 0 } });
  assert.equal(await createDirectorStore({ copies, keys }).save(saved), true);
  const again = await createDirectorStore({ copies, keys }).load<Tournament>(t.id);
  assert.deepEqual(again, saved);
});

test("credentials: the key is in the secure store under keyName(id) and nowhere in device storage", async () => {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const key = directorKey();
  const t = lives("Friday", ["Ann"]);
  await createDirectorStore({ copies, keys }).save(copyOf(t, key, { undo: [lives("Friday")] }));
  assert.equal(keys.map.get(keyName(t.id)), key);
  assert.equal(everything(copies).includes(key), false, "the key must not be in the copy store");
  assert.ok(copies.map.has(copyName(t.id)));
  assert.ok(copies.map.has(INDEX_NAME));
  // Only the key lives in the secure store: no event copy there.
  assert.deepEqual([...keys.map.keys()], [keyName(t.id)]);
  assert.match(keyName(t.id), /^[A-Za-z0-9._-]+$/, "secure store refuses other characters");
});

test("list: events on this phone, most recently changed first, with status and no key", async () => {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const older = { ...lives("Monday", [], 1), updatedAt: 1000 };
  const newer = { ...lives("Tuesday", [], 2), updatedAt: 2000 };
  const k1 = directorKey();
  const k2 = directorKey();
  await store.save(copyOf(older, k1));
  await store.save(copyOf(newer, k2, { unsent: true, saveId: "save-id-0002" }));
  const rows = await store.list();
  assert.deepEqual(
    rows.map((r) => [r.id, r.name, r.kind, r.status, r.unsent]),
    [
      [newer.id, "Tuesday", "lives", "setup", true],
      [older.id, "Monday", "lives", "setup", false],
    ],
  );
  const text = JSON.stringify(rows);
  assert.equal(text.includes(k1) || text.includes(k2), false);
});

test("undo is cut to UNDO_DEPTH; a full store keeps the event without undo before giving up", async () => {
  const keys = memKeyStore();
  const t = lives("Long night", ["Ann", "Bo", "Cy"]);
  const undo = Array.from({ length: UNDO_DEPTH + 10 }, (_, i) => ({ ...t, updatedAt: i }));
  const plain = memCopyStore();
  await createDirectorStore({ copies: plain, keys }).save(copyOf(t, directorKey(), { undo }));
  assert.equal((await createDirectorStore({ copies: plain, keys }).load<Tournament>(t.id))?.undo.length, UNDO_DEPTH);

  const small = memCopyStore({ limit: JSON.stringify(t).length * 3 });
  assert.equal(await createDirectorStore({ copies: small, keys }).save(copyOf(t, directorKey(), { undo })), true);
  assert.deepEqual((await createDirectorStore({ copies: small, keys }).load<Tournament>(t.id))?.undo, []);

  const full = memCopyStore({ limit: 10 });
  assert.equal(await createDirectorStore({ copies: full, keys }).save(copyOf(t, directorKey())), false);
});

test("A6: remove takes the copy, the key and the list line off this phone", async () => {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const t = lives("Gone soon");
  const stay = lives("Stays", [], 5);
  await store.save(copyOf(t, directorKey()));
  await store.save(copyOf(stay, directorKey()));
  await store.remove(t.id);
  assert.equal(await store.load(t.id), null);
  assert.equal(keys.map.has(keyName(t.id)), false);
  assert.equal(copies.map.has(copyName(t.id)), false);
  assert.deepEqual((await store.list()).map((r) => r.id), [stay.id]);
});

test("a copy whose key is missing, or whose copy is broken, loads as null", async () => {
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const t = lives("Half here");
  await store.save(copyOf(t, directorKey()));
  keys.map.delete(keyName(t.id));
  assert.equal(await store.load(t.id), null);
  const u = lives("Broken", [], 9);
  await store.save(copyOf(u, directorKey()));
  copies.map.set(copyName(u.id), "{not json");
  assert.equal(await store.load(u.id), null);
});

test("an id that isn't an event id is a bug in the caller", async () => {
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const t = { ...lives("Bad id"), id: "../../etc" };
  await assert.rejects(store.save(copyOf(t, directorKey())), TypeError);
});
