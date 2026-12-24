// DMS3 test-first (tests/dms3-contract.md): how the Sign-ups tab shows the list
// (lib/director/signups.ts signupsView, contactLine, parseSpots). Acceptance 2 (cap edge
// cases, moved up in order), 3 (restore where the server says), 4 (no jumps), and the
// row actions the web offers.
import test from "node:test";
import assert from "node:assert/strict";
import type { SignupAdminReply } from "@runout/api/contract";
import type { Tournament } from "@runout/domain/engine";
import { MAX_CAP, addRegistrations } from "@runout/domain/signup";
import { LOCKED_CANCELLED, LOCKED_STARTED, contactLine, parseSpots, signupsView, type SignupsView } from "../lib/director/signups.ts";
import { lives } from "./dms1-fakes.ts";
import { fakeSignupServer, person } from "./dms3-fakes.ts";

const KEY = "dms3-view-key-0123456789abcdef";

/** An event with these people signed up in this order, sign-ups open with `cap`. */
function event(names: string[], cap: number | null) {
  const fake = fakeSignupServer();
  const t = lives("Thursday Lives");
  fake.seed(t.id, KEY, { open: true, cap });
  for (const n of names) fake.signUp(t.id, person(n));
  const list = (): SignupAdminReply => {
    const s = fake.settingsOf(t.id);
    return { open: s?.open ?? false, cap: s?.cap ?? null, registrations: fake.regs(t.id) };
  };
  const reg = (name: string) => {
    const r = fake.regs(t.id).find((x) => x.name === name);
    if (!r) throw new Error(`no sign-up for ${name}`);
    return r;
  };
  return { fake, t, list, reg };
}
const names = (rows: { registration: { name: string } }[]) => rows.map((r) => r.registration.name);
const change = async (e: ReturnType<typeof event>, name: string, status: "confirmed" | "waitlisted" | "withdrawn") =>
  e.fake.server.status({ id: e.t.id, key: KEY, registrationId: e.reg(name).id, status });
const setCap = (e: ReturnType<typeof event>, cap: number | null) => e.fake.server.settings({ id: e.t.id, key: KEY, open: true, cap });

test("sections: confirmed and waiting in the server's line order, never by name; places on the waiting list count from 1", () => {
  const e = event(["Zed", "Amy", "Moe", "Bea", "Kai"], 2);
  const v = signupsView(e.t, e.list());
  assert.deepEqual(names(v.confirmed), ["Zed", "Amy"]);
  assert.deepEqual(names(v.waiting), ["Moe", "Bea", "Kai"]);
  assert.deepEqual(v.waiting.map((r) => r.place), [1, 2, 3]);
  assert.deepEqual(v.confirmed.map((r) => r.place), [null, null]);
  assert.equal(v.spotsLeft, 0);
  assert.equal(v.overCap, 0);
  assert.deepEqual([v.open, v.cap, v.locked], [true, 2, null]);
});

test("sections: a player's own cancel is listed apart, most recent first, with no Restore; a director's Remove is listed with Restore", async () => {
  const e = event(["Ann", "Bo", "Cy", "Di"], null);
  e.fake.playerCancels(e.t.id, e.reg("Bo").id);
  e.fake.playerCancels(e.t.id, e.reg("Di").id);
  await change(e, "Cy", "withdrawn");
  const v = signupsView(e.t, e.list());
  assert.deepEqual(names(v.cancelled), ["Di", "Bo"]);
  assert.deepEqual(names(v.removed), ["Cy"]);
  for (const r of v.cancelled) assert.deepEqual(r.actions, []);
  assert.deepEqual(v.removed[0].actions, ["restore"]);
});

test("row actions match the web tab: Add and Remove on confirmed, Confirm (move up) and Remove on waiting, Restore on removed", async () => {
  const e = event(["Ann", "Bo", "Cy"], 1);
  await change(e, "Cy", "withdrawn");
  const v = signupsView(e.t, e.list());
  assert.deepEqual(v.confirmed[0].actions, ["add", "remove"]);
  assert.deepEqual(v.waiting[0].actions, ["confirm", "remove"]);
  assert.deepEqual(v.removed[0].actions, ["restore"]);
});

test("a sign-up already in the player list shows so, offers neither Add nor Remove, and isn't counted in Add N", () => {
  const e = event(["Ann", "Bo", "Cy"], null);
  const t = addRegistrations(e.t, [e.reg("Ann")]);
  const v = signupsView(t, e.list());
  const ann = v.confirmed.find((r) => r.registration.name === "Ann");
  assert.ok(ann);
  assert.equal(ann.inPlayers, true);
  assert.equal(ann.playerId, t.players.find((p) => p.registrationId === ann.registration.id)?.id);
  assert.deepEqual(ann.actions, []);
  assert.deepEqual(v.toAdd.map((r) => r.name), ["Bo", "Cy"]);
});

test("a player who cancelled after being added is flagged with Remove from players, until the event starts", () => {
  const e = event(["Ann", "Bo"], null);
  const t = addRegistrations(e.t, [e.reg("Ann"), e.reg("Bo")]);
  e.fake.playerCancels(e.t.id, e.reg("Ann").id);
  const v = signupsView(t, e.list());
  assert.equal(v.cancelled[0].inPlayers, true);
  assert.deepEqual(v.cancelled[0].actions, ["remove-from-players"]);
  const started = signupsView({ ...t, status: "running" } as Tournament, e.list());
  assert.deepEqual(started.cancelled[0].actions, []);
});

test("locked: once started or cancelled the switch says why and Add is gone; confirm, restore and remove stay (web parity)", async () => {
  const e = event(["Ann", "Bo"], 1);
  const running = signupsView({ ...e.t, status: "running" } as Tournament, e.list());
  assert.equal(running.locked, LOCKED_STARTED);
  assert.deepEqual(running.toAdd, []);
  assert.deepEqual(running.confirmed[0].actions, ["remove"]);
  assert.deepEqual(running.waiting[0].actions, ["confirm", "remove"]);
  const cancelled = signupsView({ ...e.t, cancelled: { at: 1, reason: "Snow" } } as Tournament, e.list());
  assert.equal(cancelled.locked, LOCKED_CANCELLED);
  assert.deepEqual(cancelled.toAdd, []);
});

test("A2: lowering the cap below the confirmed count removes nobody; the view says how many are over", async () => {
  const e = event(["Ann", "Bo", "Cy", "Di", "Ed"], 5);
  await setCap(e, 3);
  const v = signupsView(e.t, e.list());
  assert.deepEqual(names(v.confirmed), ["Ann", "Bo", "Cy", "Di", "Ed"]);
  assert.equal(v.overCap, 2);
  assert.equal(v.spotsLeft, 0);
  assert.deepEqual(v.waiting, []);
});

test("A2: raising the cap moves people up from the waiting list oldest first, and the list marks exactly them as moved up", async () => {
  const e = event(["Ann", "Bo", "Cy", "Di", "Ed", "Flo"], 2);
  const before = signupsView(e.t, e.list());
  await setCap(e, 4);
  const after = signupsView(e.t, e.list(), before);
  assert.deepEqual(names(after.confirmed), ["Ann", "Bo", "Cy", "Di"]);
  assert.deepEqual(names(after.confirmed.filter((r) => r.movedUp)), ["Cy", "Di"]);
  assert.deepEqual(names(after.waiting), ["Ed", "Flo"]);
  assert.deepEqual(after.waiting.map((r) => r.place), [1, 2]);
  // The mark stays while the tab is open, through polls that change nothing.
  const again = signupsView(e.t, e.list(), after);
  assert.deepEqual(names(again.confirmed.filter((r) => r.movedUp)), ["Cy", "Di"]);
  // A view built fresh (the tab opened again) has no marks.
  assert.deepEqual(signupsView(e.t, e.list()).confirmed.filter((r) => r.movedUp), []);
});

test("A2: removing a confirmed player moves the next one up and marks them; confirming a waiting player past the cap moves nobody else", async () => {
  const e = event(["Ann", "Bo", "Cy", "Di"], 2);
  const v0 = signupsView(e.t, e.list());
  await change(e, "Ann", "withdrawn");
  const v1 = signupsView(e.t, e.list(), v0);
  assert.deepEqual(names(v1.confirmed), ["Bo", "Cy"]);
  assert.deepEqual(names(v1.confirmed.filter((r) => r.movedUp)), ["Cy"]);
  await change(e, "Di", "confirmed");
  const v2 = signupsView(e.t, e.list(), v1);
  assert.deepEqual(names(v2.confirmed), ["Bo", "Cy", "Di"]);
  assert.equal(v2.overCap, 1);
});

test("A3: Restore puts a removed player back where the server says (their first place in line), confirmed if a spot is free", async () => {
  const e = event(["Ann", "Bo", "Cy", "Di", "Ed"], 2);
  await change(e, "Cy", "withdrawn");
  const removed = signupsView(e.t, e.list());
  assert.deepEqual(names(removed.waiting), ["Di", "Ed"]);
  await change(e, "Cy", "waitlisted");
  const restored = signupsView(e.t, e.list(), removed);
  assert.deepEqual(names(restored.waiting), ["Cy", "Di", "Ed"], "back in the place they first signed up");
  assert.deepEqual(restored.removed, []);
  await change(e, "Ann", "withdrawn");
  await change(e, "Ann", "waitlisted");
  const back = signupsView(e.t, e.list(), restored);
  assert.deepEqual(names(back.confirmed), ["Bo", "Cy"], "Ann's spot went to Cy, the first in line, while Ann was removed");
  assert.deepEqual(names(back.waiting), ["Ann", "Di", "Ed"]);
});

test("A4: a list that didn't change answers the same view, so nothing on screen moves", () => {
  const e = event(["Ann", "Bo", "Cy"], 2);
  const v = signupsView(e.t, e.list());
  assert.equal(signupsView(e.t, e.list(), v), v);
});

test("A4: new sign-ups land at the end of their section; rows already shown keep their place and stay the same objects", () => {
  const e = event(["Ann", "Bo", "Cy"], 4);
  const v0 = signupsView(e.t, e.list());
  for (const n of ["Di", "Ed", "Flo"]) e.fake.signUp(e.t.id, person(n));
  const v1: SignupsView = signupsView(e.t, e.list(), v0);
  assert.deepEqual(names(v1.confirmed), ["Ann", "Bo", "Cy", "Di"]);
  assert.deepEqual(names(v1.waiting), ["Ed", "Flo"]);
  v0.confirmed.forEach((row, i) => assert.equal(v1.confirmed[i], row, `${row.registration.name} is the same row object`));
});

test("the contact line is the web's: phone, email, Fargo rating, skill and Fargo ID, missing parts left out", () => {
  const e = event(["Ann"], null);
  const r = e.reg("Ann");
  assert.equal(contactLine(r), `${r.phone} · ${r.email} · Fargo ${r.fargoRating} · Skill ${r.skill} · ID ${r.fargoId}`);
  assert.equal(contactLine({ ...r, email: null, fargoRating: null, skill: null, fargoId: null }), r.phone);
});

test("spots field: 0 is no limit, 1 to MAX_CAP are spots, anything else says why in parseWhole's words", () => {
  assert.deepEqual(parseSpots("0"), { ok: true, value: 0 });
  assert.deepEqual(parseSpots(" 12 "), { ok: true, value: 12 });
  assert.deepEqual(parseSpots(String(MAX_CAP)), { ok: true, value: MAX_CAP });
  assert.deepEqual(parseSpots(String(MAX_CAP + 1)), { ok: false, error: `No more than ${MAX_CAP}` });
  assert.deepEqual(parseSpots("-3"), { ok: false, error: "Can't be negative" });
  assert.deepEqual(parseSpots("1.5"), { ok: false, error: "Enter a whole number, like 2" });
  assert.deepEqual(parseSpots(""), { ok: false, error: "Enter a number" });
});

test("an event that never took sign-ups shows closed, no limit, and nobody", () => {
  const t = lives("Thursday Lives");
  const v = signupsView(t, { open: false, cap: null, registrations: [] });
  assert.deepEqual([v.open, v.cap, v.spotsLeft, v.overCap], [false, null, null, 0]);
  assert.deepEqual([v.confirmed, v.waiting, v.cancelled, v.removed, v.toAdd], [[], [], [], [], []]);
});
