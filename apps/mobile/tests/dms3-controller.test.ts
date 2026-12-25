// DMS3 test-first (tests/dms3-contract.md): the Sign-ups tab's reads and changes
// (lib/director/signups.ts createSignupsController, createPoller). Acceptance 1 (open, close,
// spots kept), 2, 3 (refused with the server's words), 4 (rush, poll merge without jumps),
// and Add to event through DMS1's save queue.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { removePlayer, type Tournament } from "@runout/domain/engine";
import { addRegistrations, CAP_MESSAGE, NO_SUCH_SIGNUP, TEAM_SIGNUP_REFUSAL } from "@runout/domain/signup";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import {
  BUSY,
  CHANGE_NO_ANSWER,
  LIST_OFFLINE,
  SIGNUPS_POLL_MS,
  createPoller,
  createSignupsController,
  signupsView,
  type SignupsView,
} from "../lib/director/signups.ts";
import { directorKey, fakeServer, lives, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";
import { WRONG_KEY, fakeSignupServer, person, settle } from "./dms3-fakes.ts";

function setup(names: string[] = [], settings: { open: boolean; cap: number | null } | null = { open: true, cap: null }, opts: { kind?: "team" } = {}) {
  const fake = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  fake.seed(t.id, key, settings, opts);
  for (const n of names) fake.signUp(t.id, person(n));
  const signups = createSignupsController({ id: t.id, key, server: fake.server });
  const reg = (name: string) => {
    const r = fake.regs(t.id).find((x) => x.name === name);
    if (!r) throw new Error(`no sign-up for ${name}`);
    return r;
  };
  return { fake, key, t, signups, reg };
}
const shown = (s: { signups: ReturnType<typeof createSignupsController> }) => s.signups.state().list?.registrations.map((r) => `${r.name}:${r.status}`);

test("the poll runs at the web's 6 s, no faster", () => {
  assert.equal(SIGNUPS_POLL_MS, 6000);
});

test("refresh shows the server's list; a second refresh while one is on its way sends nothing", async () => {
  const s = setup(["Ann", "Bo"]);
  const [a, b] = await Promise.all([s.signups.refresh(), s.signups.refresh()]);
  assert.deepEqual([a, b].sort(), ["shown", "skipped"]);
  assert.equal(s.fake.lists().length, 1);
  assert.deepEqual(shown(s), ["Ann:confirmed", "Bo:confirmed"]);
  assert.equal(s.signups.state().problem, null);
});

test("A1: closing sends the cap as it is and stops new sign-ups; reopening keeps the cap the director set", async () => {
  const s = setup(["Ann"], { open: true, cap: 12 });
  await s.signups.refresh();
  assert.deepEqual(await s.signups.toggle(true, null), { ok: true });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: false, cap: 12 });
  const late = s.fake.signUp(s.t.id, person("Late Larry"));
  assert.equal(late.kind, "refused", "the public page refuses while closed");
  assert.deepEqual(await s.signups.toggle(false, null), { ok: true });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: true, cap: 12 });
  assert.equal(s.signups.state().list?.open, true, "the list is read again after the change");
});

test("A1 (#161): spots typed but not saved go with the open tap, so the tap never undoes them", async () => {
  const s = setup([], { open: false, cap: 8 });
  await s.signups.refresh();
  assert.deepEqual(await s.signups.toggle(false, { ok: true, value: 20 }), { ok: true });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: true, cap: 20 });
  // Spots committed and the tap straight after, before the first save is back: both land, in order.
  const [one, two] = await Promise.all([s.signups.setSpots(0), s.signups.toggle(true, null)]);
  assert.deepEqual([one, two], [{ ok: true }, { ok: true }]);
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: false, cap: null }, "0 spots is no limit, and the close kept it");
  assert.deepEqual(s.fake.changes().map((c) => [c.open, c.cap]), [[true, 20], [true, null], [false, null]]);
});

test("A1: bad typed spots send nothing and say why; spots the server refuses come back as a spots problem in its words", async () => {
  const s = setup([], { open: false, cap: null });
  await s.signups.refresh();
  assert.deepEqual(await s.signups.toggle(false, { ok: false, error: "No more than 200" }), { ok: false, reason: "spots", message: "Spots: No more than 200" });
  assert.equal(s.fake.changes().length, 0);
  assert.deepEqual(await s.signups.setSpots(500), { ok: false, reason: "spots", message: CAP_MESSAGE });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: false, cap: null }, "nothing was written");
});

test("settings before the list has loaded send nothing", async () => {
  const s = setup();
  const r = await s.signups.toggle(false, null);
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.reason, "loading");
  assert.equal(s.fake.changes().length, 0);
});

test("a team event's settings are refused in the server's words", async () => {
  const s = setup([], { open: false, cap: null }, { kind: "team" });
  await s.signups.refresh();
  assert.deepEqual(await s.signups.toggle(false, null), { ok: false, reason: "refused", message: TEAM_SIGNUP_REFUSAL });
});

test("A2: Move up, Remove and Restore send one status change each by sign-up id, then the list is read again", async () => {
  const s = setup(["Ann", "Bo", "Cy"], { open: true, cap: 2 });
  await s.signups.refresh();
  assert.deepEqual(await s.signups.move(s.reg("Ann").id, "withdrawn"), { ok: true });
  assert.deepEqual(shown(s), ["Ann:withdrawn", "Bo:confirmed", "Cy:confirmed"], "Cy moved up when Ann was removed");
  assert.deepEqual(await s.signups.move(s.reg("Ann").id, "waitlisted"), { ok: true });
  assert.deepEqual(shown(s), ["Ann:waitlisted", "Bo:confirmed", "Cy:confirmed"]);
  assert.deepEqual(await s.signups.move(s.reg("Ann").id, "confirmed"), { ok: true });
  assert.deepEqual(shown(s), ["Ann:confirmed", "Bo:confirmed", "Cy:confirmed"]);
  assert.deepEqual(
    s.fake.changes().map((c) => [c.registrationId, c.status]),
    [
      [s.reg("Ann").id, "withdrawn"],
      [s.reg("Ann").id, "waitlisted"],
      [s.reg("Ann").id, "confirmed"],
    ],
  );
});

test("a second tap while a status change is on its way sends nothing and says so", async () => {
  const s = setup(["Ann", "Bo"]);
  await s.signups.refresh();
  const first = s.signups.move(s.reg("Ann").id, "withdrawn");
  assert.equal(s.signups.state().moving, true);
  const second = await s.signups.move(s.reg("Bo").id, "withdrawn");
  assert.deepEqual(second, { ok: false, reason: "busy", message: BUSY });
  assert.deepEqual(await first, { ok: true });
  assert.equal(s.signups.state().moving, false);
  assert.equal(s.fake.changes().length, 1);
});

test("A3: a sign-up that isn't this event's is refused in the server's words and changes nothing", async () => {
  const s = setup(["Ann"]);
  await s.signups.refresh();
  assert.deepEqual(await s.signups.move("5e300000-0000-4000-8000-999999999999", "withdrawn"), { ok: false, reason: "refused", message: NO_SUCH_SIGNUP });
  assert.deepEqual(shown(s), ["Ann:confirmed"]);
});

test("A3: a wrong key is refused in the server's words, the list is dropped and nothing is asked again", async () => {
  const s = setup(["Ann"]);
  await s.signups.refresh();
  const wrong = createSignupsController({ id: s.t.id, key: directorKey(), server: s.fake.server });
  assert.equal(await wrong.refresh(), "refused");
  assert.deepEqual(wrong.state(), { list: null, problem: WRONG_KEY, notDirector: true, moving: false });
  assert.equal(await wrong.refresh(), "skipped", "each wrong key counts toward the server's limit, so it isn't asked again");
  assert.deepEqual(await wrong.move(s.reg("Ann").id, "withdrawn"), { ok: false, reason: "not-director", message: WRONG_KEY });
  assert.equal(s.fake.lists().filter((c) => c.key !== s.key).length, 1);
  assert.equal(s.fake.changes().length, 0);
});

test("a change refused for the key drops the list the phone held", async () => {
  const s = setup(["Ann"]);
  await s.signups.refresh();
  const ann = s.reg("Ann").id;
  // The event's key changed elsewhere (or the event is gone): the next change hears wrong-key.
  s.fake.seed(s.t.id, directorKey(), { open: true, cap: null });
  const r = await s.signups.move(ann, "withdrawn");
  assert.deepEqual(r, { ok: false, reason: "not-director", message: WRONG_KEY });
  assert.equal(s.signups.state().list, null);
  assert.equal(s.signups.state().notDirector, true);
});

test("offline: a read keeps the last list under LIST_OFFLINE; the next good read clears it", async () => {
  const s = setup(["Ann"]);
  await s.signups.refresh();
  s.fake.state.mode = "down";
  assert.equal(await s.signups.refresh(), "offline");
  assert.deepEqual(shown(s), ["Ann:confirmed"]);
  assert.equal(s.signups.state().problem, LIST_OFFLINE);
  s.fake.state.mode = "up";
  assert.equal(await s.signups.refresh(), "shown");
  assert.equal(s.signups.state().problem, null);
});

test("a change with no answer may have gone through: it isn't sent again, the director is told, and the list is read again", async () => {
  const s = setup(["Ann", "Bo"], { open: true, cap: 1 });
  await s.signups.refresh();
  s.fake.state.loseNextReply = true;
  assert.deepEqual(await s.signups.move(s.reg("Ann").id, "withdrawn"), { ok: false, reason: "no-answer", message: CHANGE_NO_ANSWER });
  assert.equal(s.fake.changes().length, 1, "not sent twice");
  assert.deepEqual(shown(s), ["Ann:withdrawn", "Bo:confirmed"], "the list read after shows it went through");
});

test("A4: a read asked before the director's change came back is not shown, so the row doesn't flick back", async () => {
  const s = setup(["Ann", "Bo"], { open: true, cap: 1 });
  await s.signups.refresh();
  const release = s.fake.holdLists();
  const slowPoll = s.signups.refresh(); // asked now: Ann confirmed, Bo waiting
  await settle();
  const moved = s.signups.move(s.reg("Ann").id, "withdrawn");
  release();
  assert.deepEqual(await moved, { ok: true });
  assert.equal(await slowPoll, "dropped");
  assert.deepEqual(shown(s), ["Ann:withdrawn", "Bo:confirmed"]);
});

test("A4 (D11 rush): 50 sign-ups in one minute all show within two polls, at most one read at a time, rows never change place", async (t) => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout"], now: 0 });
  t.after(() => mock.timers.reset());
  const s = setup([], { open: true, cap: 30 });
  const poller = createPoller({ every: SIGNUPS_POLL_MS, run: () => s.signups.refresh() });
  let view: SignupsView | null = null;
  const placeOf = new Map<string, number>();
  const jumps: string[] = [];
  const look = () => {
    const list = s.signups.state().list;
    if (!list) return;
    view = signupsView(s.t, list, view);
    [...view.confirmed, ...view.waiting].forEach((row, i) => {
      const id = row.registration.id;
      if (placeOf.has(id) && placeOf.get(id) !== i) jumps.push(`${row.registration.name} ${placeOf.get(id)} -> ${i}`);
      placeOf.set(id, i);
    });
  };
  poller.start();
  poller.start(); // a second start runs no second loop
  let arrived = 0;
  for (let ms = 0; ms <= 60_000 + 2 * SIGNUPS_POLL_MS; ms += 100) {
    // One sign-up every 1.2 s for the first minute.
    while (arrived < 50 && arrived * 1200 <= ms) s.fake.signUp(s.t.id, person(`Rush ${String(++arrived).padStart(2, "0")}`));
    mock.timers.tick(100);
    await settle(4);
    look();
  }
  poller.stop();
  const view50 = view as SignupsView | null;
  assert.ok(view50);
  assert.equal(view50.confirmed.length + view50.waiting.length, 50);
  assert.equal(view50.confirmed.length, 30);
  assert.deepEqual(jumps, []);
  assert.equal(s.fake.state.maxListsAtOnce, 1);
  const reads = s.fake.lists().length;
  assert.ok(reads >= 12 && reads <= 13, `one read every 6 s over 72 s, got ${reads}`);
  mock.timers.tick(60_000);
  await settle(4);
  assert.equal(s.fake.lists().length, reads, "nothing after stop");
});

test("poller: a tick while the last read is still going is skipped", async (t) => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout"], now: 0 });
  t.after(() => mock.timers.reset());
  let runs = 0;
  let finish!: () => void;
  const poller = createPoller({
    every: 1000,
    run: () => {
      runs++;
      return new Promise<void>((done) => (finish = done));
    },
  });
  poller.start();
  await settle(2);
  assert.equal(runs, 1, "runs at once");
  mock.timers.tick(3500);
  await settle(2);
  assert.equal(runs, 1, "the first run is still going");
  finish();
  await settle(2);
  mock.timers.tick(1000);
  await settle(2);
  assert.equal(runs, 2);
  poller.stop();
});

test("Add to event goes through DMS1's save queue: offline it shows Saved offline, saves on reconnect, and the copy has no contact details", async () => {
  const s = setup(["Ann", "Bo"]);
  await s.signups.refresh();
  const events = fakeServer();
  const copies = memCopyStore();
  const store = createDirectorStore({ copies, keys: memKeyStore() });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: events.server, newSaveId });
  events.seed(s.t, s.key, 1);
  await store.save({ t: s.t, key: s.key, undo: [], rev: 1, unsent: false });
  const event = createEventController<Tournament>({ id: s.t.id, store, sync, newSaveId });
  await event.open();
  const list = s.signups.state().list;
  assert.ok(list);
  const view = signupsView(s.t, list);
  events.state.mode = "down";
  assert.deepEqual(await event.apply((x) => addRegistrations(x, view.toAdd)), { ok: true });
  assert.equal(sync.state(s.t.id).status, "offline");
  events.state.mode = "up";
  await sync.flushAll();
  assert.equal(sync.state(s.t.id).status, "saved");
  assert.deepEqual(event.current()?.t.players.map((p) => p.name), ["Ann", "Bo"]);
  const stored = [...copies.map.values()].join("\n");
  for (const r of list.registrations) {
    assert.equal(stored.includes(r.phone), false, "phone in the stored copy");
    if (r.email) assert.equal(stored.includes(r.email), false, "email in the stored copy");
    if (r.fargoId) assert.equal(stored.includes(r.fargoId), false, "Fargo ID in the stored copy");
  }
  const sent = JSON.stringify(events.rows.get(s.t.id)?.event);
  for (const r of list.registrations) assert.equal(sent.includes(r.phone), false, "phone in the saved event");
  // Remove from players (a player who cancelled after being added) is the same queue.
  const ann = event.current()?.t.players.find((p) => p.name === "Ann");
  assert.ok(ann);
  assert.deepEqual(await event.apply((x) => removePlayer(x, ann.id)), { ok: true });
});

/** The fake's routes, with one call of a kind held: "before" waits to reach the server, "answer" reaches it and waits to answer. */
function holding(server: ReturnType<typeof fakeSignupServer>["server"]) {
  const holds: { kind: "list" | "settings" | "status"; when: "before" | "answer"; gate: Promise<void> }[] = [];
  const hold = (kind: "list" | "settings" | "status", when: "before" | "answer") => {
    let release!: () => void;
    holds.push({ kind, when, gate: new Promise<void>((done) => (release = done)) });
    return release;
  };
  const take = (kind: string) => {
    const i = holds.findIndex((h) => h.kind === kind);
    return i < 0 ? null : holds.splice(i, 1)[0];
  };
  const wrap =
    <A, R>(kind: "list" | "settings" | "status", call: (a: A) => Promise<R>) =>
    async (a: A): Promise<R> => {
      const h = take(kind);
      if (h?.when === "before") await h.gate;
      const answer = call(a);
      if (h?.when === "answer") await h.gate;
      return answer;
    };
  return {
    hold,
    server: { list: wrap("list", server.list), settings: wrap("settings", server.settings), status: wrap("status", server.status), details: server.details },
  };
}

function waitingSetup() {
  // Five spots full and Bo waiting, sign-ups closed: the director is about to lower the spots and open.
  const s = setup(["Ann", "Al", "Amy", "Ari", "Ava", "Bo"], { open: true, cap: 5 });
  Object.assign(s.fake.settingsOf(s.t.id)!, { open: false });
  const held = holding(s.fake.server);
  const signups = createSignupsController({ id: s.t.id, key: s.key, server: held.server });
  return { ...s, signups, held };
}

test("#161 on the phone: a Move up while the spots save's reload is on its way doesn't make the next open tap put back the old spots", async () => {
  const s = waitingSetup();
  await s.signups.refresh();
  assert.equal(s.reg("Bo").status, "waitlisted");
  const release = s.fake.holdLists();
  const spots = s.signups.setSpots(2);
  await settle(); // the save is in and its reload is asked, held
  const releaseStatus = s.held.hold("status", "answer");
  const moved = s.signups.move(s.reg("Bo").id, "confirmed");
  await settle();
  release(); // the reload answers after the Move up started, so its list is not shown
  assert.deepEqual(await spots, { ok: true });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: false, cap: 2 });
  // The spots field shows the saved 2 with nothing typed, so the tap sends no typed spots.
  const opened = s.signups.toggle(false, null);
  await settle();
  releaseStatus();
  assert.deepEqual(await opened, { ok: true });
  assert.deepEqual(await moved, { ok: true });
  const saves = s.fake.changes().filter((c) => c.kind === "settings");
  assert.deepEqual(saves.map((c) => [c.open, c.cap]), [[false, 2], [true, 2]]);
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: true, cap: 2 });
});

test("#161 on the phone: a slow read asked before the spots save landed never puts the old spots back, even when it's dropped", async () => {
  const s = waitingSetup();
  await s.signups.refresh();
  const releaseSave = s.held.hold("settings", "before");
  const spots = s.signups.setSpots(2);
  await settle();
  const releasePoll = s.held.hold("list", "answer");
  const poll = s.signups.refresh(); // reads cap 5: the save hasn't reached the server
  await settle();
  releaseSave(); // the save lands and its reload reads cap 2
  assert.deepEqual(await spots, { ok: true });
  const releaseStatus = s.held.hold("status", "answer");
  const moved = s.signups.move(s.reg("Bo").id, "confirmed");
  await settle();
  releasePoll(); // the old read answers now, after the Move up started
  assert.equal(await poll, "dropped");
  const opened = s.signups.toggle(false, null);
  await settle();
  releaseStatus();
  assert.deepEqual(await opened, { ok: true });
  assert.deepEqual(await moved, { ok: true });
  assert.deepEqual(s.fake.settingsOf(s.t.id), { open: true, cap: 2 });
});
