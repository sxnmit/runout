// Fixtures for the DMS5 tests (tests/dms5-*.test.ts). Not a test file itself.
// Events are made with the engine the web uses, with a seeded random source, so every run
// builds the same players and the same draws. Saves go through DMS1's real store, sync and
// event controller against tests/dms1-fakes.ts's fake server (the real decideSave rule).

import { addPlayer, createTournament, currentMatches, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { checkSnapshot } from "@runout/domain/save";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorKey, fakeServer, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

export const NAMES = ["Ann", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal", "Ivy", "Jo", "Kai", "Lu", "Mo"];

export type Money = { entryFee?: number; houseFee?: number; firstPct?: number };

/**
 * A lives event in setup with `count` players (rating 500, so 3 lives each, or `lives` each).
 * `paid`: how many of the first players paid at the door (addPlayer's paid flag, as the web form).
 */
export function event(count: number, money: Money = {}, opts: { paid?: number; lives?: number; seed?: number; tables?: number; name?: string } = {}): Tournament {
  const rng = seeded(opts.seed ?? 5);
  let t = createTournament({ name: opts.name ?? "Thursday Lives", tables: opts.tables ?? 2, ...money }, rng);
  for (let i = 0; i < count; i++) {
    const name = i < NAMES.length ? NAMES[i] : `Player ${i + 1}`;
    t = addPlayer(t, { name, ...(opts.lives ? { lives: opts.lives } : { rating: 500 }), paid: i < (opts.paid ?? 0) }, rng);
  }
  return t;
}

/** Started with the engine's own start, on a seeded draw. */
export const started = (t: Tournament, seed = 9): Tournament => start(t, seeded(seed));

/** Enters `n` results, the first-listed player of the lowest table winning each, as the web would. */
export function play(t: Tournament, n: number, seed = 13): Tournament {
  const rng = seeded(seed);
  for (let i = 0; i < n && t.status === "running"; i++) {
    const m = currentMatches(t)
      .filter((x) => !x.winner && x.table != null)
      .sort((a, b) => (a.table ?? 0) - (b.table ?? 0))[0];
    if (!m) throw new Error("no match on a table");
    t = reportWinner(t, m.id, m.a, rng);
  }
  return t;
}

/** Plays until `left` players are still in (or the event is done). */
export function playDownTo(t: Tournament, left: number, seed = 13): Tournament {
  while (t.status === "running" && t.players.filter((p) => p.lives > 0).length > left) t = play(t, 1, seed++);
  return t;
}

export const idOf = (t: Tournament, name: string): string => {
  const p = t.players.find((x) => x.name === name);
  if (!p) throw new Error(`no player ${name}`);
  return p.id;
};

/** Players still in, by name. */
export const stillIn = (t: Tournament) => t.players.filter((p) => p.lives > 0).map((p) => p.name).sort();

/** A phone with DMS1's real store, sync and controller, holding `t` as the server does (rev 1). */
export async function phone(t: Tournament) {
  const fake = fakeServer();
  const key = directorKey();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  fake.seed(t, key, 1);
  await store.save({ t, key, undo: [], rev: 1, unsent: false });
  const controller = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
  await controller.open();
  return { fake, key, copies, keys, store, sync, event: controller, id: t.id };
}

/** The server's stored director copy of the event. */
export const serverCopy = (fake: ReturnType<typeof fakeServer>, id: string) => fake.rows.get(id)?.event as Tournament;

/** What the save route publishes for the server's copy: checkSnapshot's public copy (toPublic). */
export function publishedCopy(fake: ReturnType<typeof fakeServer>, id: string) {
  const checked = checkSnapshot(id, serverCopy(fake, id));
  if (!checked.ok) throw new Error("the server copy would be refused");
  return checked.publicCopy as Record<string, unknown>;
}

/** The phone's copy now (throws when it has none). */
export function held(p: { event: { current(): { t: Tournament } | null } }): Tournament {
  const copy = p.event.current();
  if (!copy) throw new Error("the phone holds no copy");
  return copy.t;
}
