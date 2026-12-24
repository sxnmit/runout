// DMS7 test-first (tests/dms7-contract.md), A3: a team event saves exactly as a lives event does
// on the phone (DMS1's acceptance 1 to 3: offline, a lost reply, refusals), its first save makes
// it on the server, and what players see is the domain's toPublic copy, with no captain, contact,
// note, payment or budget in it. Also A1's create: the web's team create, kept unsent until the
// team screen opens it.
import test from "node:test";
import assert from "node:assert/strict";
import { CONFLICT, KEPT, saveStateLabel, type Saved } from "@runout/domain/director/save-state";
import { addTeam, toPublic, type TeamEvent } from "@runout/domain/teams";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorPath } from "../lib/director/events-here.ts";
import { TEAM_CREATE, TEAM_NO_ROOM, createTeam } from "../components/director/team/create-team.ts";
import { formStep, teamsTab } from "../components/director/team/team-view.ts";
import { WRONG_KEY, directorKey, fakeServer, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";
import { held, input, phone, publishedCopy, serverCopy, teamEvent, withTeams } from "./dms7-fixtures.ts";

const draftOf = (name: string) => {
  const i = input(name);
  return { name, captain: i.captain ?? "", contact: i.contact ?? "", notes: i.notes ?? "", players: i.players.map((x) => ({ name: x.name, sl: String(x.sl) })) };
};
const addStep = (e: TeamEvent, name: string, pay = 0) => {
  const s = formStep(e, draftOf(name), null, pay, seeded(name.length));
  if (!s.ok) throw new Error(s.error);
  return s.step;
};

test("A3: a team added offline is 'Saved offline', survives a restart, and saves once with one Idempotency-Key when back", async () => {
  const p = await phone(withTeams(teamEvent(), ["Breakers"], [100]));
  p.fake.state.mode = "down";
  assert.deepEqual(await p.event.apply(addStep(held(p), "Rail Birds", 100)), { ok: true });
  assert.equal(p.sync.state(p.id).status, "offline");
  assert.equal(saveStateLabel(p.sync.state(p.id).status), "Saved offline");
  const made = held(p);
  assert.equal(p.event.current()?.unsent, true);

  // The app is killed and opened again with the connection back.
  p.fake.state.mode = "up";
  const after = p.fresh();
  await after.event.open();
  await after.sync.flushAll();
  assert.equal(after.sync.state(p.id).status, "saved");
  assert.deepEqual(serverCopy(p.fake, p.id).teams.map((t) => [t.name, t.paid]), [
    ["Breakers", 100],
    ["Rail Birds", 100],
  ]);
  assert.equal(new Set(p.fake.saves().map((c) => c.saveId)).size, 1, "every try carried the one save id");
  assert.equal(p.fake.writes.length, 1, "the server stored it once");
  assert.deepEqual(serverCopy(p.fake, p.id).teams, made.teams);
});

test("A3: a payment whose reply was lost is sent again with the same key, answered once, and ends Saved", async () => {
  const p = await phone(withTeams(teamEvent(), ["Breakers"], [0]));
  p.fake.state.loseNextReplies = 1;
  const deposit = teamsTab(held(p)).cards[0].actions.find((a) => a.id === "deposit")?.step;
  assert.ok(deposit);
  await p.event.apply(deposit);
  await p.sync.flushAll();
  assert.equal(p.sync.state(p.id).status, "saved");
  const ids = p.fake.saves().map((c) => c.saveId);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1], "the retry carried the same Idempotency-Key");
  assert.equal(p.fake.writes.length, 1);
  assert.equal(serverCopy(p.fake, p.id).teams[0].paid, 100, "paid once, not twice");
});

test("A3: a wrong key stops retrying, shows the server's words, and keeps the team on the phone", async () => {
  const p = await phone(teamEvent());
  const copy = (await p.store.load<TeamEvent>(p.id)) as Saved<TeamEvent>;
  await p.store.save({ ...copy, key: directorKey() });
  await p.event.reread();
  await p.event.apply(addStep(held(p), "Breakers"));
  const state = p.sync.state(p.id);
  assert.equal(state.status, "refused");
  assert.ok(state.message?.startsWith(WRONG_KEY), state.message ?? "");
  assert.ok(state.message?.includes(KEPT));
  assert.equal(saveStateLabel(state.status), "Not saved");
  const before = p.fake.saves().length;
  await p.sync.flushAll();
  assert.equal(p.fake.saves().length, before, "no retry until the next change");
  assert.equal(p.event.current()?.unsent, true);
  assert.deepEqual(held(p).teams.map((t) => t.name), ["Breakers"], "nothing is silently dropped");
});

test("A3: an invalid save shows the server's message as is", async () => {
  const p = await phone(teamEvent());
  p.fake.state.refuseNext = { code: "invalid", message: "That event is missing parts a saved event needs. Nothing was saved." };
  await p.event.apply(addStep(held(p), "Breakers"));
  const state = p.sync.state(p.id);
  assert.equal(state.status, "refused");
  assert.ok(state.message?.startsWith("That event is missing parts a saved event needs. Nothing was saved."));
});

test("A3: stale: the laptop saved first; the phone takes the laptop's teams and says so with CONFLICT", async () => {
  const e = teamEvent();
  const p = await phone(e);
  p.fake.laptopSaves(addTeam(e, input("Side Pocket"), 0, seeded(2)));
  await p.event.apply(addStep(held(p), "Breakers"));
  assert.deepEqual(p.sync.state(p.id), { status: "stale", message: CONFLICT });
  assert.deepEqual(held(p).teams.map((t) => t.name), ["Side Pocket"]);
  assert.equal(p.event.current()?.unsent, false);
});

test("A3: what players get is toPublic's copy: no captain, contact, notes, payment or budget", async () => {
  const p = await phone(teamEvent());
  await p.event.apply(addStep(held(p), "Breakers", 180));
  await p.sync.flushAll();
  const pub = publishedCopy(p.fake, p.id);
  assert.deepEqual(pub, toPublic(serverCopy(p.fake, p.id)) as unknown as Record<string, unknown>);
  const text = JSON.stringify(pub);
  for (const secret of ["905-555-0142", "Ann (captain)", "Pays at the door", "otherCosts", "\"paid\"", "contact", "captain", "notes"]) {
    assert.equal(text.includes(secret), false, `the public copy holds ${secret}`);
  }
});

test("A1: create keeps the web's team defaults, a fresh id and key, unsent at rev 0, and sends nothing yet", async () => {
  const fake = fakeServer();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const key = directorKey();
  const made = await createTeam({ store, rng: seeded(5), newKey: () => key }, { name: "Sunday Scotch Doubles", date: "2027-02-07" });
  assert.equal(made.ok, true);
  if (!made.ok) return;
  assert.equal(made.path, directorPath(made.id, "team"));
  assert.equal(made.path, `/director/team/${made.id}`);
  const saved = await store.load<TeamEvent>(made.id);
  assert.ok(saved);
  assert.deepEqual([saved.key, saved.rev, saved.unsent, saved.undo.length], [key, 0, true, 0]);
  assert.deepEqual(
    { kind: saved.t.kind, name: saved.t.name, date: saved.t.date, teamFee: saved.t.teamFee, deposit: saved.t.deposit, maxTeams: saved.t.maxTeams, slCap: saved.t.slCap, teamSize: saved.t.teamSize, prizes: saved.t.prizes, teams: saved.t.teams },
    { kind: "team", name: "Sunday Scotch Doubles", date: "2027-02-07", teamFee: 180, deposit: 100, maxTeams: 24, slCap: 16, teamSize: 3, prizes: [1500, 700, 300], teams: [] },
  );
  assert.equal(fake.saves().length, 0, "the team screen sends the first save, not the create");
  assert.equal([...copies.map.values()].some((v) => v.includes(key)), false, "the key is not in the copy store");

  // The team screen opens it: the first save makes it on the server.
  const sync = createDirectorSync({ store, server: fake.server, newSaveId: saveIds() });
  const event = createEventController<TeamEvent>({ id: made.id, store, sync, newSaveId: saveIds() });
  await event.open();
  assert.equal(fake.saves().length, 1);
  assert.equal(sync.state(made.id).status, "saved");
  assert.equal(fake.rows.get(made.id)?.rev, 1);
});

test("A1: create with no name takes the web's 'Team tournament'; a full phone keeps nothing and says so", async () => {
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const made = await createTeam({ store, rng: seeded(6), newKey: directorKey }, { name: "  ", date: "" });
  assert.equal(made.ok, true);
  if (made.ok) assert.equal((await store.load<TeamEvent>(made.id))?.t.name, "Team tournament");

  const full = createDirectorStore({ copies: memCopyStore({ limit: 10 }), keys: memKeyStore() });
  const none = await createTeam({ store: full, rng: seeded(7), newKey: directorKey }, { name: "Too big", date: "" });
  assert.deepEqual(none, { ok: false, message: TEAM_NO_ROOM });
  assert.ok(TEAM_NO_ROOM.length > 0);
  assert.deepEqual(await full.list(), []);
});

test("A1: the create form's words are the web's team create", () => {
  assert.deepEqual(TEAM_CREATE, {
    kindLabel: "Team event",
    nameLabel: "Name",
    dateLabel: "Date",
    defaultName: "Team tournament",
    note: "Team size, fees, cap and prizes are set on the next screen.",
    button: "Create and open registration",
  });
});
