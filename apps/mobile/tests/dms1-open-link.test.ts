// DMS1 test-first (tests/dms1-contract.md): acceptance 5 (paste or open a director link) and
// 6 (remove from this device), and the director cases of lib/links.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { NOTHING_TO_RUN, NOT_A_DIRECTOR_LINK, REMOVED_NOTE, directorPath, openDirectorLink, removeFromDevice } from "../lib/director/events-here.ts";
import { createDirectorStore, keyName } from "../lib/director/store.ts";
import { LINK_HOST, appPath, directorLink } from "../lib/links.ts";
import { WRONG_KEY, directorKey, everything, fakeServer, lives, memCopyStore, memKeyStore, seeded } from "./dms1-fakes.ts";

const KEY = "Zq3-director_key-0123456789";

test("directorLink reads lives and team director links on the link host and runout://", () => {
  assert.deepEqual(directorLink(`https://${LINK_HOST}/t/abc123#k=${KEY}`), { eventId: "abc123", key: KEY, kind: "lives" });
  assert.deepEqual(directorLink(`  https://${LINK_HOST}/team/abc123#k=${KEY} `), { eventId: "abc123", key: KEY, kind: "team" });
  assert.deepEqual(directorLink(`runout://t/abc123#k=${KEY}`), { eventId: "abc123", key: KEY, kind: "lives" });
});

test("directorLink opens nothing for other sites, other paths, a key in the query, or a key too short", () => {
  for (const bad of [
    `https://${LINK_HOST}.evil.example/t/abc123#k=${KEY}`,
    `http://${LINK_HOST}/t/abc123#k=${KEY}`,
    `https://${LINK_HOST}/t/abc123?k=${KEY}`,
    `https://${LINK_HOST}/t/abc123#k=short`,
    `https://${LINK_HOST}/t/ABC!23#k=${KEY}`,
    `https://${LINK_HOST}/live/abc123#k=${KEY}`,
    `https://${LINK_HOST}/t/abc123`,
    "abc123",
    "",
  ]) {
    assert.equal(directorLink(bad), null, bad);
  }
});

test("a director link never becomes an in-app route: appPath stays null and the screen path has no key", () => {
  assert.equal(appPath(`https://${LINK_HOST}/t/abc123#k=${KEY}`), null);
  assert.equal(appPath(`https://${LINK_HOST}/team/abc123#k=${KEY}`), null);
  assert.equal(appPath(`runout://t/abc123#k=${KEY}`), null);
  assert.equal(directorPath("abc123"), "/director/abc123");
});

function phone() {
  const fake = fakeServer();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  return { fake, copies, keys, store, deps: { store, server: fake.server } };
}

test("A5: a right director link adds the event to this phone, with the key only in the secure store", async () => {
  const p = phone();
  const key = directorKey();
  const t = lives("Thursday Lives", ["Ann", "Bo"]);
  p.fake.seed(t, key, 3);
  const result = await openDirectorLink(p.deps, `https://${LINK_HOST}/t/${t.id}#k=${key}`);
  assert.deepEqual(result, { ok: true, eventId: t.id, kind: "lives", already: false });
  const copy = await p.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.rev, copy?.unsent, copy?.key, copy?.t.name], [3, false, key, "Thursday Lives"]);
  assert.equal(p.keys.map.get(keyName(t.id)), key);
  assert.equal(everything(p.copies).includes(key), false);
  assert.deepEqual((await p.store.list()).map((r) => r.id), [t.id]);
  assert.equal(JSON.stringify(result).includes(key), false, "the answer the screen routes on has no key");
});

test("A5: a wrong key says the server's words and keeps nothing", async () => {
  const p = phone();
  const t = lives("Thursday Lives");
  p.fake.seed(t, directorKey(), 1);
  const wrong = directorKey();
  assert.deepEqual(await openDirectorLink(p.deps, `https://${LINK_HOST}/t/${t.id}#k=${wrong}`), { ok: false, message: WRONG_KEY });
  assert.equal(WRONG_KEY, "That is not the director key for this event.");
  assert.equal(p.copies.map.size + p.keys.map.size, 0);
});

test("A5: no answer from the server keeps nothing and says to try again", async () => {
  const p = phone();
  const t = lives("Thursday Lives");
  const key = directorKey();
  p.fake.seed(t, key, 1);
  p.fake.state.mode = "down";
  const result = await openDirectorLink(p.deps, `https://${LINK_HOST}/t/${t.id}#k=${key}`);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && /connection|reach/i.test(result.message), !result.ok ? result.message : "");
  assert.equal(p.copies.map.size + p.keys.map.size, 0);
});

test("A5: text that isn't a director link asks nothing of the server", async () => {
  const p = phone();
  assert.deepEqual(await openDirectorLink(p.deps, `https://${LINK_HOST}/live/abc123`), { ok: false, message: NOT_A_DIRECTOR_LINK });
  assert.equal(p.fake.calls.length, 0);
});

test("A5: a server copy a director can't run here keeps nothing", async () => {
  const p = phone();
  const key = directorKey();
  const t = lives("Old event");
  p.fake.seed(t, key, 1);
  const row = p.fake.rows.get(t.id);
  if (row) p.fake.rows.set(t.id, { ...row, event: null });
  assert.deepEqual(await openDirectorLink(p.deps, `https://${LINK_HOST}/t/${t.id}#k=${key}`), { ok: false, message: NOTHING_TO_RUN });
  assert.equal(p.copies.map.size + p.keys.map.size, 0);
});

test("A5: opening the link of an event already here keeps this phone's copy and its unsent change", async () => {
  const p = phone();
  const key = directorKey();
  const t = lives("Thursday Lives", ["Ann"]);
  p.fake.seed(t, key, 1);
  const mine = addPlayer(t, { name: "Bo", rating: 500 }, seeded(2));
  await p.store.save({ t: mine, key, undo: [t], rev: 1, unsent: true, saveId: "save-id-here", synced: { t, undo: 0 } });
  const result = await openDirectorLink(p.deps, `https://${LINK_HOST}/t/${t.id}#k=${key}`);
  assert.deepEqual(result, { ok: true, eventId: t.id, kind: "lives", already: true });
  const copy = await p.store.load<Tournament>(t.id);
  assert.deepEqual([copy?.unsent, copy?.saveId, copy?.t.players.map((x) => x.name)], [true, "save-id-here", ["Ann", "Bo"]]);
});

test("A5: a team director link stores a team event", async () => {
  const p = phone();
  const key = directorKey();
  const team = createTeamEvent({ name: "Team Night" });
  p.fake.seed(team, key, 1);
  const result = await openDirectorLink(p.deps, `https://${LINK_HOST}/team/${team.id}#k=${key}`);
  assert.deepEqual(result, { ok: true, eventId: team.id, kind: "team", already: false });
  assert.equal((await p.store.list())[0]?.kind, "team");
});

test("A6: remove from this device clears the copy and key, says the event stays online, and sends nothing", async () => {
  const p = phone();
  const key = directorKey();
  const t = lives("Thursday Lives");
  await p.store.save({ t, key, undo: [], rev: 2, unsent: false });
  const note = await removeFromDevice({ store: p.store }, t.id);
  assert.equal(note, REMOVED_NOTE);
  assert.match(REMOVED_NOTE, /stays online/);
  assert.equal(await p.store.load(t.id), null);
  assert.equal(p.keys.map.has(keyName(t.id)), false);
  assert.deepEqual(await p.store.list(), []);
  assert.equal(p.fake.calls.length, 0);
});
