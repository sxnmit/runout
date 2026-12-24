// DMS3 test-first (tests/dms3-contract.md), acceptance 5 and 6: the parts of the Sign-ups tab
// that ride on open web drafts. They stay `todo` (reported, never failing the run) until the
// draft merges into dev; then the Builder drops the todo flag and makes them pass. The rules
// are looked up by name at run time so this file compiles before the drafts land.
// D15 (agent/252-check-in, PR 264) is on dev since Dec 24: its todo flag is dropped by DMS8
// (tests/dms8-contract.md), whose tests cover the check-in screen itself.
import test from "node:test";
import assert from "node:assert/strict";
import type { Registration } from "@runout/domain/signup";
import type { Tournament } from "@runout/domain/engine";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { signupsView } from "../lib/director/signups.ts";
import { directorKey, fakeServer, lives, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";
import { fakeSignupServer, person } from "./dms3-fakes.ts";

const F3 = "waits on D15 and on a field for a rating the director confirmed (F3, not in any draft yet)";
const D18 = "waits on agent/166-duplicate-names (D18) merging into dev";

async function lookUp(spec: string, name: string): Promise<unknown> {
  const mod = (await import(spec)) as Record<string, unknown>;
  return mod[name];
}

test("A5: a confirmed sign-up checks in offline through DMS1's queue, once, and the copy has no contact details", async () => {
  const checkIn = (await lookUp("@runout/domain/signup", "checkIn")) as ((t: Tournament, r: Registration) => Tournament) | undefined;
  assert.equal(typeof checkIn, "function", "checkIn from agent/252-check-in");
  if (!checkIn) return;
  const signups = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  signups.seed(t.id, key, { open: true, cap: null });
  signups.signUp(t.id, person("Ann"));
  const [ann] = signups.regs(t.id);
  const events = fakeServer();
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: events.server, newSaveId });
  events.seed(t, key, 1);
  await store.save({ t, key, undo: [], rev: 1, unsent: false });
  const event = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
  await event.open();
  events.state.mode = "down";
  assert.deepEqual(await event.apply((x) => checkIn(x, ann)), { ok: true });
  assert.deepEqual(await event.apply((x) => checkIn(x, ann)), { ok: true }, "a second tap adds nobody");
  assert.equal(sync.state(t.id).status, "offline");
  events.state.mode = "up";
  await sync.flushAll();
  assert.equal(sync.state(t.id).status, "saved");
  assert.deepEqual(event.current()?.t.players.map((p) => p.registrationId), [ann.id]);
  assert.equal([...copies.map.values()].join("\n").includes(ann.phone), false);
});

test("A5/F3: a checked-in player's rating shows as confirmed by the director", { todo: F3 }, () => {
  assert.fail("F3 has no data field yet: decide where 'confirmed by the director' is kept (the player in the event copy is the only place the phone writes), then write this test against it");
});

test("A6: two sign-ups with the same name (Alex W. and alex  w.) both show the duplicate badge; others don't", { todo: D18 }, async () => {
  const sameName = await lookUp("@runout/domain/names", "sameName");
  assert.equal(typeof sameName, "function", "sameName from agent/166-duplicate-names");
  const fake = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  fake.seed(t.id, key, { open: true, cap: null });
  for (const n of ["Alex W.", "Bo", "alex  w."]) fake.signUp(t.id, person(n));
  const v = signupsView(t, { open: true, cap: null, registrations: fake.regs(t.id) });
  const badges = v.confirmed.map((r) => [r.registration.name, (r as unknown as { sameName?: boolean }).sameName === true]);
  assert.deepEqual(badges, [
    ["Alex W.", true],
    ["Bo", false],
    ["alex  w.", true],
  ]);
});
