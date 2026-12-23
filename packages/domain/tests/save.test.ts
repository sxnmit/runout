import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MAX_KEY_LENGTH, MIN_KEY_LENGTH, parseDirectorKey, sameKey } from "../src/access.ts";
import { checkSave, checkSnapshot, decideSave, refuseBeforeLock, type StoredSave } from "../src/save.ts";
import { directorCopy } from "../src/load.ts";
import { addPlayer, createTournament, toPublic } from "../src/engine.ts";
import { addTeam, createTeamEvent, toPublic as toPublicTeams } from "../src/teams.ts";

const hash = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
const KEY = "k".repeat(24);
const H = hash(KEY);
const OTHER = hash("x".repeat(24));

// ---------------------------------------------------------------------------
// parseDirectorKey: save_tournament refused a null key, a key under 16 characters
// ---------------------------------------------------------------------------

test("a missing, null or non-string Authorization header has no key (#156)", () => {
  for (const header of [undefined, null, 0, 42, true, {}, [], [`Bearer ${KEY}`]]) {
    assert.equal(parseDirectorKey(header), null, `${JSON.stringify(header)}`);
  }
});

test("only 'Bearer <key>' carries a key", () => {
  assert.equal(parseDirectorKey(KEY), null, "no scheme");
  assert.equal(parseDirectorKey(`Basic ${KEY}`), null);
  assert.equal(parseDirectorKey(`Bearer${KEY}`), null, "no space");
  assert.equal(parseDirectorKey("Bearer "), null, "empty key");
  assert.equal(parseDirectorKey(`Bearer ${KEY}`), KEY);
});

test("the Bearer scheme is matched in any case (RFC 9110)", () => {
  assert.equal(parseDirectorKey(`bearer ${KEY}`), KEY);
  assert.equal(parseDirectorKey(`BEARER ${KEY}`), KEY);
  assert.equal(parseDirectorKey(`BeArEr ${KEY}`), KEY);
  assert.equal(parseDirectorKey(`bearer ${"a".repeat(MIN_KEY_LENGTH - 1)}`), null, "the length rules still hold");
});

test("a key is 16 to 200 characters, counted as Postgres counts them", () => {
  assert.equal(parseDirectorKey(`Bearer ${"a".repeat(MIN_KEY_LENGTH - 1)}`), null, "15");
  assert.equal(parseDirectorKey(`Bearer ${"a".repeat(MIN_KEY_LENGTH)}`), "a".repeat(16), "16");
  assert.equal(parseDirectorKey(`Bearer ${"a".repeat(MAX_KEY_LENGTH)}`), "a".repeat(200), "200");
  assert.equal(parseDirectorKey(`Bearer ${"a".repeat(MAX_KEY_LENGTH + 1)}`), null, "201");
  // Eight emoji are 16 UTF-16 units but 8 characters: Postgres's length() says 8, so refused.
  assert.equal(parseDirectorKey(`Bearer ${"🎱".repeat(8)}`), null);
  assert.equal(parseDirectorKey(`Bearer ${"🎱".repeat(16)}`), "🎱".repeat(16));
});

test("sameKey matches equal hashes only, and a missing stored hash never matches", () => {
  assert.equal(sameKey(H, H), true);
  assert.equal(sameKey(H, OTHER), false);
  assert.equal(sameKey(H, H.slice(0, -1)), false, "different length");
  assert.equal(sameKey(null, H), false, "an event row with no key row");
  assert.equal(sameKey("", ""), false, "an empty stored hash");
  assert.equal(sameKey(undefined as unknown as string, H), false);
});

// ---------------------------------------------------------------------------
// decideSave: first save wins, key hash check, rev compare-and-swap, replays
// ---------------------------------------------------------------------------

const B = hash("the body");
const stored = (over: Partial<StoredSave> = {}): StoredSave => ({ keyHash: H, rev: 5, lastSaveId: null, lastSaveHash: null, ...over });

test("the first save of an id creates it at revision 1, whatever its base revision says", () => {
  assert.deepEqual(decideSave(null, { keyHash: H, baseRev: 0, saveId: null, bodyHash: B }), { kind: "create", rev: 1 });
  // save_tournament creates a missing event without looking at p_base_rev; so does the server.
  assert.deepEqual(decideSave(null, { keyHash: H, baseRev: 7, saveId: "s1", bodyHash: B }), { kind: "create", rev: 1 });
});

test("after the first save, another key is refused, before any revision is compared", () => {
  assert.deepEqual(decideSave(stored(), { keyHash: OTHER, baseRev: 5, saveId: null, bodyHash: B }), { kind: "wrong-key" });
  assert.deepEqual(decideSave(stored(), { keyHash: OTHER, baseRev: 0, saveId: null, bodyHash: B }), { kind: "wrong-key" }, "a second first save with another key");
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1" }), { keyHash: OTHER, baseRev: 4, saveId: "s1", bodyHash: B }), { kind: "wrong-key" }, "a known save id does not stand in for the key");
});

test("an event row with no key row can be saved by nobody (#156: a null hash never matches)", () => {
  assert.deepEqual(decideSave(stored({ keyHash: null }), { keyHash: H, baseRev: 5, saveId: null, bodyHash: B }), { kind: "wrong-key" });
});

test("a save based on the stored revision is accepted as the next one", () => {
  assert.deepEqual(decideSave(stored(), { keyHash: H, baseRev: 5, saveId: null, bodyHash: B }), { kind: "update", rev: 6 });
  assert.deepEqual(decideSave(stored(), { keyHash: H, baseRev: 5, saveId: "s2", bodyHash: B }), { kind: "update", rev: 6 });
});

test("a save based on an older or a newer revision is stale and carries the stored revision", () => {
  assert.deepEqual(decideSave(stored(), { keyHash: H, baseRev: 4, saveId: null, bodyHash: B }), { kind: "stale", rev: 5 });
  assert.deepEqual(decideSave(stored(), { keyHash: H, baseRev: 0, saveId: null, bodyHash: B }), { kind: "stale", rev: 5 });
  assert.deepEqual(decideSave(stored(), { keyHash: H, baseRev: 6, saveId: null, bodyHash: B }), { kind: "stale", rev: 5 });
});

test("a retry of the last accepted save is answered again and writes nothing", () => {
  // The save with id s1 was based on 4 and made 5; its reply was lost.
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1", lastSaveHash: B }), { keyHash: H, baseRev: 4, saveId: "s1", bodyHash: B }), { kind: "replay", rev: 5 });
  // The same for a first save whose reply was lost.
  assert.deepEqual(decideSave(stored({ rev: 1, lastSaveId: "s0", lastSaveHash: B }), { keyHash: H, baseRev: 0, saveId: "s0", bodyHash: B }), { kind: "replay", rev: 1 });
});

test("the last save id sent again with a different body is refused, never answered as saved", () => {
  // s1 was based on 4 and made 5; a copy changed since (say, upgraded on a reload) comes back under s1.
  const other = hash("another body");
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1", lastSaveHash: B }), { keyHash: H, baseRev: 4, saveId: "s1", bodyHash: other }), { kind: "save-id-reused", rev: 5 });
  // No stored hash cannot prove it is the same save either.
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1", lastSaveHash: null }), { keyHash: H, baseRev: 4, saveId: "s1", bodyHash: B }), { kind: "save-id-reused", rev: 5 });
  // The wrong key is still refused first.
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1", lastSaveHash: B }), { keyHash: OTHER, baseRev: 4, saveId: "s1", bodyHash: other }), { kind: "wrong-key" });
});

test("a wrong key is refused before the lock; a new event or the right key goes on to the lock", () => {
  assert.deepEqual(refuseBeforeLock({ keyHash: H }, { keyHash: OTHER }), { kind: "wrong-key" });
  assert.deepEqual(refuseBeforeLock({ keyHash: null }, { keyHash: H }), { kind: "wrong-key" }, "an event row with no key row");
  assert.equal(refuseBeforeLock({ keyHash: H }, { keyHash: H }), null);
  assert.equal(refuseBeforeLock(null, { keyHash: H }), null, "a first save: the lock and the insert decide who wins");
});

test("a retry after someone else saved is stale, not a replay", () => {
  // s1 made 5, then another save (here, the old function, which keeps last_save_id) made 6.
  assert.deepEqual(decideSave(stored({ rev: 6, lastSaveId: "s1" }), { keyHash: H, baseRev: 4, saveId: "s1", bodyHash: B }), { kind: "stale", rev: 6 });
});

test("no save id is never the same save as no save id (null is not equal to null)", () => {
  assert.deepEqual(decideSave(stored({ lastSaveId: null }), { keyHash: H, baseRev: 4, saveId: null, bodyHash: B }), { kind: "stale", rev: 5 });
});

test("another save id is not a replay", () => {
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1" }), { keyHash: H, baseRev: 4, saveId: "s2", bodyHash: B }), { kind: "stale", rev: 5 });
  assert.deepEqual(decideSave(stored({ lastSaveId: "s1" }), { keyHash: H, baseRev: 5, saveId: "s2", bodyHash: B }), { kind: "update", rev: 6 });
});

// ---------------------------------------------------------------------------
// checkSnapshot: save_tournament refused a missing state and an id that differs
// ---------------------------------------------------------------------------

const rng = () => 0.42;
const tournament = () => addPlayer(createTournament({ name: "Thursday", houseFee: 5 }, rng), { name: "Ann", rating: 600, paid: true }, rng);
const trio = [{ name: "Bo", sl: 5 }, { name: "Cy", sl: 5 }, { name: "Di", sl: 5 }];
const teamEvent = () =>
  addTeam(createTeamEvent({ name: "Triple Threat", teamFee: 180, slCap: 16 }, rng), { name: "Breakers", captain: "Bo", contact: "416-555-0102", notes: "pays cash", players: trio }, 100);

test("a lives tournament is accepted and its public copy is the one the app publishes", () => {
  const t = tournament();
  const checked = checkSnapshot(t.id, t);
  assert.ok(checked.ok);
  assert.deepEqual(checked.publicCopy, toPublic(t));
  const text = JSON.stringify(checked.publicCopy);
  assert.ok(!text.includes(t.seed), "the seed stays private");
  assert.ok(!("paid" in checked.publicCopy.players[0]), "who has paid stays private");
});

test("a team event is accepted and its public copy holds no contacts or payments", () => {
  const e = teamEvent();
  const checked = checkSnapshot(e.id, e);
  assert.ok(checked.ok);
  assert.deepEqual(checked.publicCopy, toPublicTeams(e));
  const text = JSON.stringify(checked.publicCopy);
  for (const secret of ["416-555-0102", "pays cash", "otherCosts", "\"paid\""]) assert.ok(!text.includes(secret), secret);
});

test("a missing or non-object event is refused", () => {
  for (const event of [undefined, null, "event", 3, [], [tournament()]]) {
    const checked = checkSnapshot("abcdef12", event);
    assert.equal(checked.ok, false, JSON.stringify(event));
  }
});

test("an event whose id is missing or differs from the path's is refused (is distinct from)", () => {
  const t = tournament();
  assert.deepEqual(checkSnapshot("other123", t), { ok: false, field: "event.id", message: "The event does not match its id. Nothing was saved." });
  const { id: _drop, ...noId } = t;
  void _drop;
  assert.equal(checkSnapshot(t.id, noId).ok, false);
  assert.equal(checkSnapshot(t.id, { ...t, id: null }).ok, false);
  assert.equal(checkSnapshot(t.id, { ...t, id: t.id.toUpperCase() }).ok, false);
});

test("a team event whose date isn't a real day is refused on save, naming the date; no date or a real day is kept (F11)", () => {
  const e = teamEvent();
  for (const date of ["2026-02-30", "2026-13-01", "2027-02-29"]) {
    assert.deepEqual(checkSave(e.id, { ...e, date }), { ok: false, field: "event.date", message: "That date isn't on the calendar. Nothing was saved." }, date);
  }
  for (const date of ["Feb 30", "2026-2-3", 20260203, null]) {
    assert.deepEqual(checkSave(e.id, { ...e, date }), { ok: false, field: "event.date", message: "Enter the date like 2026-12-23. Nothing was saved." }, String(date));
  }
  for (const date of ["", "2028-02-29", "2026-12-31"]) assert.equal(checkSave(e.id, { ...e, date }).ok, true, date);
  // checkSave is checkSnapshot first: its refusals come through unchanged, and a lives event has no date check.
  assert.deepEqual(checkSave(e.id, { ...e, id: "other" }), checkSnapshot(e.id, { ...e, id: "other" }));
  const t = tournament();
  assert.equal(checkSave(t.id, { ...t, date: "Jan 8" }).ok, true);
});

test("an old team event saved with a bad date still loads, date as stored, so its director can fix it (F11)", () => {
  const e = teamEvent();
  for (const date of ["2026-02-30", "Jan 8"]) {
    const old = { ...e, date };
    // The load path's checks (checkSnapshot, directorCopy) don't look at the date.
    assert.equal(checkSnapshot(e.id, old).ok, true, date);
    const loaded = directorCopy(e.id, { priv: old, pub: null });
    assert.equal(loaded.ok, true, date);
    assert.equal(loaded.ok && "kind" in loaded.event && loaded.event.date, date);
    // A save of it as it is is refused; once the director fixes the date it saves.
    assert.equal(checkSave(e.id, old).ok, false);
    assert.equal(checkSave(e.id, { ...old, date: "2026-02-28" }).ok, true);
  }
});

test("a public copy sent as the director's copy is refused, for both kinds", () => {
  const t = tournament();
  assert.deepEqual(checkSnapshot(t.id, toPublic(t)), { ok: false, field: "event", message: "Only the director's full copy of an event can be saved." });
  const e = teamEvent();
  assert.equal(checkSnapshot(e.id, toPublicTeams(e)).ok, false);
});

test("a tournament on an older format, or with no usable seed, is refused", () => {
  const t = tournament();
  assert.equal(checkSnapshot(t.id, { ...t, v: 2 }).ok, false);
  assert.equal(checkSnapshot(t.id, { ...t, seed: "" }).ok, false);
  assert.equal(checkSnapshot(t.id, { ...t, seed: 7 }).ok, false);
});

test("an event whose lists are not lists is refused, naming the list", () => {
  const t = tournament();
  for (const list of ["players", "matches", "draws"]) {
    assert.deepEqual(checkSnapshot(t.id, { ...t, [list]: null }), { ok: false, field: `event.${list}`, message: "That event is missing parts a saved event needs. Nothing was saved." });
  }
  const e = teamEvent();
  assert.equal(checkSnapshot(e.id, { ...e, teams: {} }).ok, false);
});

test("an event the public copy cannot be built from is refused, not thrown", () => {
  const t = tournament();
  const checked = checkSnapshot(t.id, { ...t, players: [null] });
  assert.equal(checked.ok, false);
});
