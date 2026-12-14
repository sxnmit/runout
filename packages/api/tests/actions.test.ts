// Runs every action against a local Postgres (PGlite) built from the real
// migrations, as the app's public role.

import test from "node:test";
import assert from "node:assert/strict";
import { createTeamEvent } from "@runout/domain/teams";
import type { SignupInput } from "@runout/domain/signup";
import {
  addPlayer,
  addRegistrations,
  createEvent,
  loadEvent,
  loadRegistrations,
  readPublicEvent,
  registerPlayer,
  reportResult,
  saveEvent,
  setRegistrationStatus,
  setSignup,
  signupInfo,
  startEvent,
  type Db,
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

const player = (name: string, phone: string, extra: Partial<SignupInput> = {}): SignupInput => ({
  name,
  phone,
  email: "",
  fargoRating: null,
  skill: null,
  fargoId: "",
  ...extra,
});

test("a whole night: create, take sign-ups, start, report every match, and a winner", async () => {
  const { db, pg } = await localDb();
  const { event, key, rev } = value(await createEvent(db, { name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, tables: 2 }));
  assert.equal(rev, 1);
  assert.match(key, /^[a-z0-9]{36}$/);
  const ref = { id: event.id, key };

  assert.equal(value(await signupInfo(db, ref)), null, "no sign-ups until the director opens them");
  value(await setSignup(db, { ...ref, open: true, cap: 3 }));
  const replies = [];
  for (const [name, phone, rating] of [
    ["Ann", "416-555-0101", 640],
    ["Ben", "416-555-0102", 520],
    ["Cat", "416-555-0103", null],
    ["Dan", "416-555-0104", 450],
  ] as const) {
    replies.push(value(await registerPlayer(db, { id: ref.id, player: player(name, phone, { fargoRating: rating }) })).status);
  }
  assert.deepEqual(replies, ["confirmed", "confirmed", "confirmed", "waitlisted"]);

  // Cat withdraws, so Dan, who was waiting, gets the spot.
  const cat = value(await loadRegistrations(db, ref)).registrations.find((r) => r.name === "Cat");
  value(await setRegistrationStatus(db, { ...ref, registrationId: cat?.id ?? "", status: "withdrawn" }));
  assert.deepEqual(value(await signupInfo(db, ref))?.confirmed, ["Ann", "Ben", "Dan"]);

  value(await addRegistrations(db, ref));
  const walkIn = value(await addPlayer(db, { ...ref, name: "Eve", lives: 2, paid: true }));
  assert.deepEqual(
    walkIn.event.players.map((p) => [p.name, p.lives]),
    [
      ["Ann", 1],
      ["Ben", 3],
      ["Dan", 4],
      ["Eve", 2],
    ],
  );

  let t = value(await startEvent(db, ref)).event;
  assert.equal(t.status, "running");
  // Whoever is listed first in each match on a table wins it, until one player is left.
  for (let i = 0; t.status === "running"; i++) {
    assert.ok(i < 50, "the tournament ends");
    const m = t.matches.find((x) => x.round === t.round && !x.winner && x.table != null);
    assert.ok(m, "a match is on a table");
    t = value(await reportResult(db, { ...ref, matchId: m.id, winnerId: m.a })).event;
  }
  assert.equal(t.players.filter((p) => p.lives > 0).length, 1);

  // The public copy follows, and never carries the seed, paid flags or anyone's phone.
  const shown = value(await readPublicEvent(db, ref));
  assert.equal((shown.event as { status: string }).status, "done");
  assert.equal(shown.rev, value(await loadEvent(db, ref)).rev);
  // Checked field by field, not as substrings of the JSON text: a random id can contain "555" or "paid" by chance.
  const keys = new Set<string>();
  const values = new Set<string>();
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) {
        keys.add(k);
        walk(v);
      }
    else if (x !== null && x !== undefined) values.add(String(x));
  };
  walk(shown);
  for (const field of ["seed", "paid", "phone", "registrationId", "key"]) assert.ok(!keys.has(field), `public copy has a ${field} field`);
  const phones = ["416-555-0101", "416-555-0102", "416-555-0103", "416-555-0104"].flatMap((p) => [p, p.replace(/\D/g, ""), `+1${p.replace(/\D/g, "")}`]);
  for (const secret of [t.seed, key, ...phones]) assert.ok(![...values].some((v) => v.includes(secret)), `public copy leaks ${secret}`);
  await pg.close();
});

test("the director key is checked, and the public read needs none", async () => {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, {}));
  const wrong = { id: event.id, key: "x".repeat(36) };

  refused(await loadEvent(db, wrong), "not-allowed", /not the director key/);
  refused(await startEvent(db, wrong), "not-allowed", /not the director key/);
  refused(await setSignup(db, { ...wrong, open: true, cap: null }), "not-allowed", /not the director key/);
  refused(await loadRegistrations(db, wrong), "not-allowed", /not the director key/);
  refused(await loadEvent(db, { id: event.id, key: "short" }), "not-allowed", /not the director key/);
  refused(await saveEvent(db, { ...wrong, event, baseRev: 1 }), "not-allowed", /not the director key/);

  const loaded = value(await loadEvent(db, { id: event.id, key }));
  assert.equal((loaded.event as typeof event).seed, event.seed);
  const shown = value(await readPublicEvent(db, { id: event.id }));
  assert.equal(shown.event.name, "9-Ball Lives");
  assert.ok(!("seed" in shown.event));
  refused(await readPublicEvent(db, { id: "nothere1" }), "not-found", /no event/);
  refused(await readPublicEvent(db, { id: "Not An Id" }), "not-found", /no event/);
  await pg.close();
});

test("a save based on an older revision is refused and changes nothing", async () => {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, { name: "Night" }));
  const ref = { id: event.id, key };
  // Another device adds a player while this one still holds revision 1.
  value(await addPlayer(db, { ...ref, name: "Ann" }));
  const late = await saveEvent(db, { ...ref, event: { ...event, name: "Renamed" }, baseRev: 1 });
  refused(late, "stale", /^Another device changed this event first\. Nothing was changed\./);
  const now = value(await loadEvent(db, ref));
  assert.equal(now.event.name, "Night");
  assert.equal(now.rev, 2);
  // Based on the current revision, it goes through.
  assert.deepEqual(value(await saveEvent(db, { ...ref, event: { ...now.event, name: "Renamed" }, baseRev: 2 })), { rev: 3 });
  // A public copy cannot be saved as the director's: it has no seed.
  const shown = value(await readPublicEvent(db, ref)).event;
  refused(await saveEvent(db, { ...ref, event: shown as never, baseRev: 3 }), "invalid", /full copy/);
  refused(await saveEvent(db, { ...ref, event: { ...now.event, id: "another1" }, baseRev: 3 }), "invalid", /match its id/);
  await pg.close();
});

test("a team event's public copy cannot overwrite the director's copy", async () => {
  const { db, pg } = await localDb();
  const key = "k".repeat(24);
  // The budget (other costs) is private: the public copy leaves it out.
  const team = createTeamEvent({ name: "Teams", otherCosts: 120 });
  value(await saveEvent(db, { id: team.id, key, event: team, baseRev: 0 }));
  // Anyone with the link can read the public copy, then try to save it back with the key.
  const shown = value(await readPublicEvent(db, { id: team.id }));
  assert.ok("public" in shown.event);
  refused(await saveEvent(db, { id: team.id, key, event: shown.event as never, baseRev: shown.rev }), "invalid", /^Only the director's full copy/);
  const kept = value(await loadEvent(db, { id: team.id, key }));
  assert.ok(!("public" in kept.event), "the director's copy is still the private one");
  assert.deepEqual(kept.event, JSON.parse(JSON.stringify(team)));
  assert.equal(kept.rev, 1);
  await pg.close();
});

test("sign-ups are added once, and not at all after the start", async () => {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, {}));
  const ref = { id: event.id, key };
  value(await setSignup(db, { ...ref, open: true, cap: null }));
  value(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }));
  value(await registerPlayer(db, { id: ref.id, player: player("Ben", "416-555-0102") }));
  value(await addRegistrations(db, ref));
  const twice = value(await addRegistrations(db, ref));
  assert.deepEqual(twice.event.players.map((p) => p.name), ["Ann", "Ben"], "calling it again adds nobody twice");
  const names = async () => {
    const { event } = value(await loadEvent(db, ref));
    return "players" in event ? event.players.map((p) => p.name) : [];
  };

  // Cat signs up after the list was taken in, and the director starts without her.
  value(await registerPlayer(db, { id: ref.id, player: player("Cat", "416-555-0103") }));
  value(await startEvent(db, ref));
  const late = await addRegistrations(db, ref);
  refused(late, "refused", /locked once the tournament starts\.$/);
  assert.deepEqual(await names(), ["Ann", "Ben"]);
  await pg.close();
});

test("malformed event data comes back as a refusal, not a crash", async () => {
  const { db, pg } = await localDb();
  const key = "k".repeat(24);
  // A caller sends a tournament with no player list.
  const broken = { v: 3, id: "broken01", seed: "s", name: "Broken" } as never;
  refused(await saveEvent(db, { id: "broken01", key, event: broken, baseRev: 0 }), "invalid", /missing parts/);
  // An older client stored one anyway: reading either copy refuses instead of throwing.
  await db.rpc("save_tournament", { p_id: "broken01", p_key: key, p_state: { v: 1, id: "broken01" }, p_private: { v: 1, id: "broken01" }, p_base_rev: 0 });
  refused(await readPublicEvent(db, { id: "broken01" }), "refused", /could not be read/);
  refused(await loadEvent(db, { id: "broken01", key }), "refused", /could not be read/);
  await pg.close();
});

test("the rules refuse in plain words, and nothing is saved", async () => {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, {}));
  const ref = { id: event.id, key };
  refused(await startEvent(db, ref), "refused", /at least 2 players/);
  value(await addPlayer(db, { ...ref, name: "Ann" }));
  value(await addPlayer(db, { ...ref, name: "Ben" }));
  const started = value(await startEvent(db, ref));
  refused(await startEvent(db, ref), "refused", /Already started/);
  refused(await reportResult(db, { ...ref, matchId: "nope", winnerId: "nope" }), "refused", /No such match/);
  const [m] = started.event.matches;
  refused(await reportResult(db, { ...ref, matchId: m.id, winnerId: "someone" }), "refused", /not in this match/);
  assert.equal(value(await loadEvent(db, ref)).rev, started.rev, "no refused change was saved");

  // Team events are run from their own screen.
  const team = createTeamEvent({ name: "Teams" });
  value(await saveEvent(db, { id: team.id, key, event: team, baseRev: 0 }));
  refused(await startEvent(db, { id: team.id, key }), "refused", /team event/);
  const teamShown = value(await readPublicEvent(db, { id: team.id })).event;
  assert.ok("public" in teamShown, "a team event is published through its own public copy");
  await pg.close();
});

test("bad input is caught before anything is sent", async () => {
  // Any call to this database fails the test: these must all stop first.
  const untouched: Db = {
    rpc: () => assert.fail("nothing should reach the database"),
    publicEvent: () => assert.fail("nothing should reach the database"),
  };
  const ref = { id: "event001", key: "k".repeat(24) };
  refused(await createEvent(untouched, { name: "x".repeat(61) }), "invalid", /60 characters/);
  refused(await createEvent(untouched, { date: "next Thursday" }), "invalid", /YYYY-MM-DD/);
  refused(await createEvent(untouched, { entryFee: 20.5 }), "invalid", /whole number of dollars/);
  refused(await createEvent(untouched, { firstPct: 40 }), "invalid", /50 to 100/);
  refused(await createEvent(untouched, { tables: 0 }), "invalid", /1 to 100/);
  refused(await startEvent(untouched, { id: "BAD ID", key: ref.key }), "not-found", /no event/);
  refused(await addPlayer(untouched, { ...ref, name: "  " }), "invalid", /name/);
  refused(await addPlayer(untouched, { ...ref, name: "Ann", rating: 54 }), "invalid", /100 to 999/);
  refused(await setSignup(untouched, { ...ref, open: true, cap: 0 }), "invalid", /between 1 and 200/);
  refused(await setRegistrationStatus(untouched, { ...ref, registrationId: "abc", status: "withdrawn" }), "not-found", /no such sign-up/);
  refused(
    await setRegistrationStatus(untouched, { ...ref, registrationId: crypto.randomUUID(), status: "banned" as never }),
    "invalid",
    /confirmed, waitlisted or withdrawn/,
  );
  refused(await registerPlayer(untouched, { id: ref.id, player: player("Ann", "call me") }), "invalid", /phone number/);
  refused(await registerPlayer(untouched, { id: ref.id, player: player("", "416-555-0101", { email: "nope" }) }), "invalid", /Enter your name\. That does not look like an email/);
  refused(await registerPlayer(untouched, { id: ref.id, player: { name: "Ann" } as never }), "invalid", /A sign-up needs/);
  assert.deepEqual(await signupInfo(untouched, { id: "BAD ID" }), { ok: true, value: null });
});

test("the database's own refusals come back in plain words", async () => {
  const { db, pg } = await localDb();
  const { event, key } = value(await createEvent(db, {}));
  const ref = { id: event.id, key };
  refused(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }), "refused", /^Sign-ups are not open for this event\.$/);
  value(await setSignup(db, { ...ref, open: false, cap: null }));
  refused(await registerPlayer(db, { id: ref.id, player: player("Ann", "416-555-0101") }), "refused", /^Sign-ups are closed\.$/);
  refused(await setRegistrationStatus(db, { ...ref, registrationId: crypto.randomUUID(), status: "withdrawn" }), "not-found", /no such sign-up/);
  await pg.close();
});

test("a database without the script, or out of reach, says so", async () => {
  const missing: Db = {
    rpc: async () => ({ data: null, error: { message: "Could not find the function", code: "PGRST202" } }),
    publicEvent: async () => ({ data: null, error: null }),
  };
  refused(await signupInfo(missing, { id: "event001" }), "not-set-up", /missing a script/);
  // supabase-js reports a request that never arrived as an error with no code.
  const offline: Db = {
    rpc: async () => ({ data: null, error: { message: "TypeError: fetch failed", code: "" } }),
    publicEvent: () => Promise.reject(new Error("offline")),
  };
  refused(await signupInfo(offline, { id: "event001" }), "unreachable", /Could not reach the server/);
  refused(await readPublicEvent(offline, { id: "event001" }), "unreachable", /Could not reach the server/);
});

test("a copy published whole by an older version is stripped before it is shown", async () => {
  const { db, pg } = await localDb();
  // Version 2 published the whole tournament, paid flags and ratings included.
  const id = "legacy01";
  const old = {
    v: 2,
    id,
    name: "Old night",
    date: "2026-01-01",
    entryFee: 30,
    houseFee: 5,
    firstPct: 70,
    tables: 1,
    status: "setup",
    round: 0,
    players: [{ id: "p1", name: "Ann", rating: 612, lives: 1, startLives: 1, paid: true, byes: 0, out: null }],
    matches: [],
    draws: [],
    outSeq: 0,
    updatedAt: 1,
  };
  await db.rpc("save_tournament", { p_id: id, p_key: "k".repeat(24), p_state: old, p_private: null, p_base_rev: 0 });
  const shown = value(await readPublicEvent(db, { id }));
  assert.deepEqual((shown.event as { players: unknown[] }).players, [{ id: "p1", name: "Ann", lives: 1, out: null }]);
  assert.ok(!JSON.stringify(shown).includes("612"));
  // With no private copy, the director's copy cannot be loaded here.
  refused(await loadEvent(db, { id, key: "k".repeat(24) }), "refused", /older version/);
  await pg.close();
});
