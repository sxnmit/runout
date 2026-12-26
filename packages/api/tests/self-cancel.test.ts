// A player cancels their own sign-up with its private code: the actions over
// 0011_signup_codes.sql, against a local Postgres (PGlite) as the public role.

import test from "node:test";
import assert from "node:assert/strict";
import type { SignupInput } from "@runout/domain/signup";
import {
  cancelSignup,
  createEvent,
  loadRegistrations,
  mySignup,
  registerPlayer,
  setSignup,
  signupInfo,
  startEvent,
  addRegistrations,
  type Db,
  type Result,
  type SignupReply,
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

const codeOf = (reply: SignupReply) => {
  assert.ok("code" in reply && typeof reply.code === "string", `a ${reply.status} sign-up comes with a code`);
  return reply.code;
};

async function eventWithSpots(db: Db, cap: number) {
  const { event, key } = value(await createEvent(db, { name: "Thursday 9-Ball" }));
  value(await setSignup(db, { id: event.id, key, open: true, cap }));
  return { id: event.id, key };
}

test("a player signs up, sees their own sign-up with the code, cancels, and the next person is in", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 1);
  const ann = codeOf(value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") })));
  const ben = value(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }));
  assert.equal(ben.status, "waitlisted");

  assert.deepEqual(value(await mySignup(db, { id: ref.id, code: ann })), { name: "Ann", status: "confirmed", withdrawnBy: null });
  assert.deepEqual(value(await cancelSignup(db, { id: ref.id, code: ann })), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  // A second tap answers the same and changes nothing.
  assert.deepEqual(value(await cancelSignup(db, { id: ref.id, code: ann })), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });

  const info = value(await signupInfo(db, ref));
  assert.deepEqual([info?.confirmed, info?.waitlisted], [["Ben"], 0]);
  const admin = value(await loadRegistrations(db, ref));
  const row = admin.registrations.find((r) => r.name === "Ann");
  assert.equal(row?.status, "withdrawn");
  assert.equal(typeof row?.cancelledAt, "number");
  await pg.close();
});

test("a phone already on the list gets no code", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 4);
  value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }));
  assert.deepEqual(value(await registerPlayer(db, { id: ref.id, player: player("Someone", "4165550101") })), { status: "listed", privateLinks: true });
  await pg.close();
});

test("a wrong or malformed code is refused in plain words, before or at the database", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 2);
  codeOf(value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") })));
  const wrong = "f".repeat(32);
  refused(await cancelSignup(db, { id: ref.id, code: wrong }), "not-found", /^This sign-up link does not work\. Ask the host\.$/);
  assert.equal(value(await mySignup(db, { id: ref.id, code: wrong })), null);

  // These never reach the database.
  const untouched: Db = {
    rpc: () => assert.fail("nothing should reach the database"),
    publicEvent: () => assert.fail("nothing should reach the database"),
  };
  for (const input of [{ id: ref.id, code: "nope" }, { id: ref.id, code: "F".repeat(32) }, { id: "BAD ID", code: wrong }, { id: ref.id } as never, null as never]) {
    refused(await cancelSignup(untouched, input), "not-found", /^This sign-up link does not work\. Ask the host\.$/);
    assert.deepEqual(await mySignup(untouched, input), { ok: true, value: null });
  }
  assert.deepEqual(value(await signupInfo(db, ref))?.confirmed, ["Ann"]);
  await pg.close();
});

test("a cancel after the start is refused with what to do instead", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 4);
  const ann = codeOf(value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") })));
  value(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }));
  value(await addRegistrations(db, ref));
  value(await startEvent(db, ref));
  refused(await cancelSignup(db, { id: ref.id, code: ann }), "refused", /^The tournament has started\. Ask the host\.$/);
  assert.equal(value(await mySignup(db, { id: ref.id, code: ann }))?.status, "confirmed");
  await pg.close();
});

test("signing up again after cancelling works, at the back of the line, with a new code", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 1);
  const first = codeOf(value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") })));
  value(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }));
  value(await cancelSignup(db, { id: ref.id, code: first }));
  const again = value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }));
  assert.equal(again.status, "waitlisted");
  assert.notEqual(codeOf(again), first);
  assert.equal(value(await mySignup(db, { id: ref.id, code: first })), null);
  await pg.close();
});

test("a database without the cancel script still takes sign-ups, with no code", async () => {
  const { db, pg } = await localDb();
  const ref = await eventWithSpots(db, 2);
  // As a database that has had 0002 but not 0011 answers.
  const older: Db = {
    rpc: (fn, args) =>
      ["sign_up", "my_signup", "cancel_signup"].includes(fn)
        ? Promise.resolve({ data: null, error: { message: `Could not find the function public.${fn}`, code: "PGRST202" } })
        : db.rpc(fn, args),
    publicEvent: (id) => db.publicEvent(id),
  };
  assert.deepEqual(value(await registerPlayer(older, { id: ref.id, player: player("Ann", "416-555-0101") })), { status: "confirmed" });
  refused(await cancelSignup(older, { id: ref.id, code: "a".repeat(32) }), "not-set-up", /missing a script/);
  assert.deepEqual(value(await signupInfo(db, ref))?.confirmed, ["Ann"]);
  await pg.close();
});

test("a cancel the database answers with nothing is a dead link, never a sign-up of null", async () => {
  // What an earlier draft of 0011 answered when a sign-up again replaced the code mid-cancel.
  const db: Db = {
    rpc: async () => ({ data: null, error: null }),
    publicEvent: async () => ({ data: null, error: null }),
  };
  refused(await cancelSignup(db, { id: "abcdefgh", code: "a".repeat(32) }), "not-found", /^This sign-up link does not work\. Ask the host\.$/);
});
