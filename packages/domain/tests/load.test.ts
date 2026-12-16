import test from "node:test";
import assert from "node:assert/strict";
import { directorCopy } from "../src/load.ts";
import { addPlayer, createTournament, reportWinner, start, toPublic, upgrade, type Tournament } from "../src/engine.ts";
import { addTeam, createTeamEvent, toPublic as toPublicTeams } from "../src/teams.ts";

let n = 3;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

/** A lives tournament two rounds in, so its draws and matches matter. */
function running(): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball", tables: 2 }, rng);
  for (const name of ["Ann", "Bo", "Cy", "Di", "Ed"]) t = addPlayer(t, { name, rating: 500 }, rng);
  t = start(t);
  const first = t.matches.find((m) => m.round === 1 && !m.winner);
  return first ? reportWinner(t, first.id, first.a) : t;
}

/** The same tournament as format 2 stored it: no seed. */
function asV2(t: Tournament) {
  const rest: Omit<Tournament, "seed"> & { seed?: string } = { ...t };
  delete rest.seed;
  return { ...rest, v: 2 as const };
}

/** As format 1 stored it: no seed, no draw history, the current round's bye kept apart. */
function asV1(t: Tournament) {
  const rest: Omit<Tournament, "seed" | "draws"> & Partial<Pick<Tournament, "seed" | "draws">> = { ...t };
  const draws = t.draws;
  delete rest.seed;
  delete rest.draws;
  return { ...rest, v: 1 as const, byes: draws.at(-1)?.bye ? [draws.at(-1)?.bye] : [] };
}

const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));

test("a stored private copy is the director's copy, unchanged when it is current", () => {
  const t = running();
  const got = directorCopy(t.id, { priv: json(t), pub: json(toPublic(t)) });
  assert.ok(got.ok);
  assert.equal(got.from, "private");
  assert.deepEqual(got.event, json(t));
});

test("a team event's private copy is the director's copy, contacts and payments included", () => {
  const e = addTeam(createTeamEvent({ name: "Triple Threat" }, rng), { name: "Breakers", captain: "Bo", contact: "416-555-0102", players: [
    { name: "Bo", sl: 5 },
    { name: "Cy", sl: 5 },
    { name: "Di", sl: 5 },
  ] }, 100);
  const got = directorCopy(e.id, { priv: json(e), pub: json(toPublicTeams(e)) });
  assert.ok(got.ok);
  assert.deepEqual(got.event, json(e));
  assert.ok(JSON.stringify(got.event).includes("416-555-0102"));
});

test("a private copy saved by an older version is brought up to date with upgrade", () => {
  const t = running();
  for (const old of [asV2(t), asV1(t)]) {
    const got = directorCopy(t.id, { priv: json(old), pub: null });
    assert.ok(got.ok, `format ${old.v}`);
    assert.equal(got.from, "private");
    assert.deepEqual(got.event, json(upgrade(json(old) as unknown as Tournament)), `format ${old.v}`);
    assert.equal((got.event as Tournament).v, 3);
    assert.equal((got.event as Tournament).seed, `legacy-${t.id}`, "every device derives the same seed");
  }
});

test("an event saved before private copies existed opens from its public copy, upgraded", () => {
  const t = running();
  for (const old of [asV2(t), asV1(t)]) {
    const got = directorCopy(t.id, { priv: null, pub: json(old) });
    assert.ok(got.ok, `format ${old.v}`);
    assert.equal(got.from, "legacy-public");
    assert.deepEqual(got.event, json(upgrade(json(old) as unknown as Tournament)));
  }
});

test("a current public copy alone is no director copy: it has no seed", () => {
  const t = running();
  assert.deepEqual(directorCopy(t.id, { priv: null, pub: json(toPublic(t)) }), { ok: false, reason: "no-director-copy" });
});

test("a team event's public copy alone is no director copy: it has no contacts or payments", () => {
  const e = createTeamEvent({ name: "Triple Threat" }, rng);
  assert.deepEqual(directorCopy(e.id, { priv: null, pub: json(toPublicTeams(e)) }), { ok: false, reason: "no-director-copy" });
});

test("a kind this version does not know is the wrong kind, private or public", () => {
  const t = running();
  const odd = { ...json(t), kind: "bracket" };
  assert.deepEqual(directorCopy(t.id, { priv: odd, pub: null }), { ok: false, reason: "wrong-kind" });
  assert.deepEqual(directorCopy(t.id, { priv: null, pub: { ...odd, v: 2 } }), { ok: false, reason: "wrong-kind" });
  assert.deepEqual(directorCopy(t.id, { priv: { ...odd, kind: null }, pub: null }), { ok: false, reason: "wrong-kind" });
});

test("what cannot be read as an event is unreadable, never thrown", () => {
  const t = running();
  const cases: [string, unknown, unknown][] = [
    ["a string", "hello", null],
    ["a number", 42, null],
    ["a list", [json(t)], null],
    ["nothing stored at all", null, null],
    ["a public copy that is not an object", null, "hello"],
    ["another event's copy", { ...json(t), id: "zzzzzzzz" }, null],
    ["no id", { ...json(t), id: undefined }, null],
    ["an unknown format", { ...json(t), v: 4 }, null],
    ["no format", { ...json(t), v: undefined }, null],
    ["format 3 without its seed (a public copy stored as private)", json(toPublic(t)), null],
    ["format 1 without its matches", { ...asV1(t), matches: undefined }, null],
    ["format 1 without its byes", { ...asV1(t), byes: undefined }, null],
    ["players that are not a list", { ...json(t), players: {} }, null],
    ["a team event without its teams", { ...json(createTeamEvent({}, rng)), teams: undefined }, null],
    ["a team event's public copy stored as private", json(toPublicTeams(createTeamEvent({}, rng))), null],
  ];
  for (const [what, priv, pub] of cases) {
    const id = isObject(priv) && typeof priv.id === "string" && priv.kind === "team" ? priv.id : t.id;
    let got;
    assert.doesNotThrow(() => (got = directorCopy(id, { priv, pub })), what);
    assert.deepEqual(got, { ok: false, reason: "unreadable" }, what);
  }
});

test("a private copy wins over the public one, even when the public one could be upgraded", () => {
  const t = running();
  const renamed = { ...json(t), name: "Private name" };
  const got = directorCopy(t.id, { priv: renamed, pub: { ...asV2(t), name: "Public name" } });
  assert.ok(got.ok);
  assert.equal(got.event.name, "Private name");
});

test("whatever loads would be taken back by a save: it is a full director's copy of this event", () => {
  const t = running();
  const got = directorCopy(t.id, { priv: null, pub: json(asV1(t)) });
  assert.ok(got.ok);
  const event = got.event as Tournament;
  assert.equal(event.id, t.id);
  assert.equal(typeof event.seed, "string");
  for (const list of [event.players, event.matches, event.draws]) assert.ok(Array.isArray(list));
});

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}
