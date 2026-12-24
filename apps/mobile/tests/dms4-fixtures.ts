// Fixtures for the DMS4 tests (tests/dms4-*.test.ts). Not a test file itself.
// Events are made with the engine the web uses, with a seeded random source, so every run
// builds the same players and the same draws. Saves go through DMS1's real store, sync and
// event controller against tests/dms1-fakes.ts's fake server (the real decideSave rule).

import { addPlayer, createTournament, type Match, type Tournament } from "@runout/domain/engine";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorKey, fakeServer, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

export const NAMES = ["Ann", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal", "Ivy", "Jo", "Kai", "Lu"];

/** A lives event in setup with `count` players (rating 500, so 3 lives each) and `tables` tables. */
export function event(count: number, tables = 2, opts: { rating?: number; seed?: number; name?: string } = {}): Tournament {
  const rng = seeded(opts.seed ?? 7);
  let t = createTournament({ name: opts.name ?? "Thursday Lives", tables }, rng);
  for (let i = 0; i < count; i++) {
    const name = i < NAMES.length ? NAMES[i] : `Player ${i + 1}`;
    t = addPlayer(t, { name, rating: opts.rating ?? 500 }, rng);
  }
  return t;
}

/** What two draws share when they are the same draw: order and bye per round (not the time it was made). */
export const drawsOf = (t: Tournament) => t.draws.map((d) => ({ round: d.round, order: d.order, bye: d.bye }));

/** Matches without their random ids: who plays whom, on which table, and the result. */
export const pairingsOf = (t: Tournament) => t.matches.map((m: Match) => ({ round: m.round, a: m.a, b: m.b, table: m.table, winner: m.winner }));

/** The player's name for an id in this copy. */
export const nameOf = (t: Tournament, id: string | null) => (id ? (t.players.find((p) => p.id === id)?.name ?? "?") : null);

/** The match on table `table` in the current round, or throws. */
export function onTable(t: Tournament, table: number): Match {
  const m = t.matches.find((x) => x.round === t.round && x.table === table && !x.winner);
  if (!m) throw new Error(`no open match on table ${table}`);
  return m;
}

/** A phone with DMS1's real store, sync and controller, holding `t` as the server does (rev 1). */
export async function phone(t: Tournament, shared?: { fake: ReturnType<typeof fakeServer>; key: string }) {
  const fake = shared?.fake ?? fakeServer();
  const key = shared?.key ?? directorKey();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  if (!shared) fake.seed(t, key, 1);
  const row = fake.rows.get(t.id);
  await store.save({ t: (row?.event as Tournament | undefined) ?? t, key, undo: [], rev: row?.rev ?? 1, unsent: false });
  const controller = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
  await controller.open();
  /** The app was killed and opened again: a new store, sync and controller over the same device storage. */
  const restart = async () => {
    const store2 = createDirectorStore({ copies, keys });
    const sync2 = createDirectorSync({ store: store2, server: fake.server, newSaveId });
    const controller2 = createEventController<Tournament>({ id: t.id, store: store2, sync: sync2, newSaveId });
    return { store: store2, sync: sync2, event: controller2 };
  };
  return { fake, key, store, sync, event: controller, restart, id: t.id };
}

/** The server's copy of the event. */
export const serverCopy = (fake: ReturnType<typeof fakeServer>, id: string) => fake.rows.get(id)?.event as Tournament;

/** The phone's copy now (throws when it has none). */
export function held(p: { event: { current(): { t: Tournament } | null } }): Tournament {
  const copy = p.event.current();
  if (!copy) throw new Error("the phone holds no copy");
  return copy.t;
}
