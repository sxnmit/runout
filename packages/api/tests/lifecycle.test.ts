// Cancel, reopen, end early and delete, against a local Postgres (PGlite)
// built from the real migrations, as the app's public role.

import test from "node:test";
import assert from "node:assert/strict";
import { createTeamEvent, type TeamEvent } from "@runout/domain/teams";
import type { SignupInput } from "@runout/domain/signup";
import type { Tournament } from "@runout/domain/engine";
import {
  addPlayer,
  cancelEvent,
  createEvent,
  deleteEvent,
  endEarly,
  loadEvent,
  readPublicEvent,
  registerPlayer,
  reopenEvent,
  saveEvent,
  setSignup,
  signupInfo,
  startEvent,
  type Result,
} from "../src/index.ts";
import { localDb } from "../src/testing.ts";

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`expected success, got ${result.reason}: ${result.error}`);
  return result.value;
}

function refused<T>(result: Result<T>, reason: string, message: RegExp) {
  assert.equal(result.ok, false, "expected a refusal");
  if (result.ok) return;
  assert.equal(result.reason, reason, result.error);
  assert.match(result.error, message);
}

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });

async function liveNight() {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, { name: "Thursday 9-Ball", tables: 2 }));
  const ref = { id: event.id, key };
  return { db, pg, ref };
}

test("cancel shows on the public copy, refuses sign-ups, and reopen takes it back", async () => {
  const { db, pg, ref } = await liveNight();
  value(await setSignup(db, { ...ref, open: true, cap: 8 }));
  value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }));

  const cancelled = value(await cancelEvent(db, { ...ref, reason: "  Venue closed  " }));
  assert.equal(cancelled.event.cancelled?.reason, "Venue closed");
  const pub = value(await readPublicEvent(db, ref));
  assert.equal(pub.event.cancelled?.reason, "Venue closed");
  assert.equal(pub.rev, cancelled.rev);

  refused(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }), "refused", /^This event was cancelled\.$/);
  refused(await addPlayer(db, { ...ref, name: "Cy", lives: 2 }), "refused", /This event is cancelled\. Reopen it first\./);
  refused(await cancelEvent(db, ref), "refused", /already cancelled/);

  value(await reopenEvent(db, ref));
  assert.equal((value(await readPublicEvent(db, ref)).event as Tournament).cancelled, undefined);
  // Since #137 a sign-up also comes back with its private cancel code.
  const back = value(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }));
  assert.equal(back.status, "confirmed");
  assert.match(String("code" in back ? back.code : ""), /^[0-9a-f]{32}$/);
  refused(await reopenEvent(db, ref), "refused", /not cancelled/);
  await pg.close();
});

test("a team event cancels and reopens the same way", async () => {
  const { db, pg } = await localDb();
  const e = createTeamEvent({ name: "Triple Threat" });
  const key = "t".repeat(36);
  value(await saveEvent(db, { id: e.id, key, event: e, baseRev: 0 }));
  const cancelled = value(await cancelEvent(db, { id: e.id, key, reason: "Not enough teams" }));
  assert.equal((cancelled.event as TeamEvent).cancelled?.reason, "Not enough teams");
  assert.equal(value(await readPublicEvent(db, { id: e.id })).event.cancelled?.reason, "Not enough teams");
  refused(await endEarly(db, { id: e.id, key }), "refused", /team event/);
  value(await reopenEvent(db, { id: e.id, key }));
  await pg.close();
});

test("end early stops a running night with the survivors sharing first", async () => {
  const { db, pg, ref } = await liveNight();
  for (const name of ["Ann", "Ben", "Cy"]) value(await addPlayer(db, { ...ref, name, lives: 2 }));
  refused(await endEarly(db, ref), "refused", /hasn't started/);
  value(await startEvent(db, ref));
  const ended = value(await endEarly(db, { ...ref, reason: "Bar closing" }));
  assert.equal(ended.event.status, "done");
  assert.equal(ended.event.ended?.reason, "Bar closing");
  const pub = value(await readPublicEvent(db, ref)).event as Tournament;
  assert.equal(pub.status, "done");
  assert.equal(pub.ended?.reason, "Bar closing");
  refused(await endEarly(db, ref), "refused", /finished/);
  refused(await cancelEvent(db, ref), "refused", /finished/);
  await pg.close();
});

test("delete removes the event, the public read says it was deleted, and nothing brings it back", async () => {
  const { db, pg, ref } = await liveNight();
  value(await setSignup(db, { ...ref, open: true, cap: null }));
  value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }));
  const before = value(await loadEvent(db, ref));

  assert.deepEqual(value(await deleteEvent(db, ref)), { deleted: true });
  assert.deepEqual(value(await deleteEvent(db, ref)), { deleted: true }, "a retry answers the same");
  refused(await readPublicEvent(db, ref), "deleted", /This event was deleted/);
  assert.equal(value(await signupInfo(db, ref)), null);
  refused(await loadEvent(db, ref), "deleted", /This event was deleted/);
  refused(await cancelEvent(db, ref), "deleted", /This event was deleted/);
  refused(await reopenEvent(db, ref), "deleted", /This event was deleted/);
  refused(await endEarly(db, ref), "deleted", /This event was deleted/);
  // A device that still holds the event cannot publish it again.
  refused(await saveEvent(db, { ...ref, event: before.event, baseRev: before.rev }), "deleted", /This event was deleted/);
  refused(await saveEvent(db, { ...ref, event: before.event, baseRev: 0 }), "deleted", /This event was deleted/);
  await pg.close();
});

test("delete needs the right key and a real event, and checks input before sending", async () => {
  const { db, pg, ref } = await liveNight();
  refused(await deleteEvent(db, { ...ref, key: "x".repeat(36) }), "not-allowed", /director key/);
  refused(await deleteEvent(db, { id: ref.id, key: "short" }), "not-allowed", /director key/);
  refused(await deleteEvent(db, { id: "nosuch01", key: ref.key }), "not-found", /no event with that id/);
  refused(await deleteEvent(db, { id: "BAD ID", key: ref.key }), "not-found", /no event with that id/);
  value(await loadEvent(db, ref));
  // A wrong key on an event that is still there is still a wrong key.
  refused(await loadEvent(db, { ...ref, key: "x".repeat(36) }), "not-allowed", /director key/);
  refused(await cancelEvent(db, { ...ref, reason: "x".repeat(200) }), "invalid", /at most 140/);
  refused(await cancelEvent(db, { ...ref, reason: 5 as unknown as string }), "invalid", /at most 140/);
  refused(await readPublicEvent(db, { id: "nosuch01" }), "not-found", /no event with that id/);
  await pg.close();
});
