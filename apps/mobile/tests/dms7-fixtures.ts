// Fixtures for the DMS7 tests (tests/dms7-*.test.ts). Not a test file itself.
// Team events are made with the domain the web uses (@runout/domain/teams) and a seeded random
// source, so every run builds the same ids. Saves go through DMS1's real store, sync and event
// controller against tests/dms1-fakes.ts's fake server (the real decideSave rule).

import { checkSnapshot } from "@runout/domain/save";
import { addTeam, createTeamEvent, type TeamEvent, type TeamInput } from "@runout/domain/teams";
import { createEventController } from "../lib/director/event-core.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { directorKey, fakeServer, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

/** Three-player rosters under the default cap of 16. */
export const ROSTERS: Record<string, [string, number][]> = {
  Breakers: [
    ["Ann", 5],
    ["Bo", 4],
    ["Cy", 6],
  ],
  "Rail Birds": [
    ["Di", 3],
    ["Ed", 7],
    ["Flo", 5],
  ],
  "Side Pocket": [
    ["Gus", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ],
  "Cue Ball": [
    ["Jo", 2],
    ["Kai", 6],
    ["Lu", 6],
  ],
};

/** A team's input as the web form sends it, with private fields set. */
export function input(name: string, extra: Partial<TeamInput> = {}): TeamInput {
  const roster = ROSTERS[name] ?? [
    [`${name} One`, 3],
    [`${name} Two`, 3],
    [`${name} Three`, 3],
  ];
  return {
    name,
    captain: `${roster[0][0]} (captain)`,
    contact: "905-555-0142",
    notes: "Pays at the door",
    players: roster.map(([n, sl]) => ({ name: n, sl })),
    ...extra,
  };
}

/** A team event as the web creates it (createTeamEvent's defaults: fee 180, deposit 100, 24 teams, cap 16, 3 players, prizes 1500/700/300). */
export function teamEvent(init: Partial<Parameters<typeof createTeamEvent>[0]> = {}, seed = 21): TeamEvent {
  return createTeamEvent({ name: "Friday Teams", date: "2027-01-08", ...init }, seeded(seed));
}

/** `names` added in order, each paying `paid[i]` (0 when missing). */
export function withTeams(e: TeamEvent, names: string[], paid: number[] = [], seed = 31): TeamEvent {
  const rng = seeded(seed);
  for (let i = 0; i < names.length; i++) e = addTeam(e, input(names[i]), paid[i] ?? 0, rng);
  return e;
}

export const teamId = (e: TeamEvent, name: string): string => {
  const t = e.teams.find((x) => x.name === name);
  if (!t) throw new Error(`no team ${name}`);
  return t.id;
};

/**
 * A phone with DMS1's real store, sync and controller holding `e` as the server does (rev 1).
 * `fresh()` is the same phone after the app was killed (same device storage).
 */
export async function phone(e: TeamEvent) {
  const fake = fakeServer();
  const key = directorKey();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const newSaveId = saveIds();
  const make = () => {
    const store = createDirectorStore({ copies, keys });
    const sync = createDirectorSync({ store, server: fake.server, newSaveId });
    const event = createEventController<TeamEvent>({ id: e.id, store, sync, newSaveId });
    return { store, sync, event };
  };
  fake.seed(e, key, 1);
  const first = make();
  await first.store.save({ t: e, key, undo: [], rev: 1, unsent: false });
  await first.event.open();
  return { fake, key, copies, keys, newSaveId, id: e.id, ...first, fresh: make };
}

/** The server's stored director copy. */
export const serverCopy = (fake: ReturnType<typeof fakeServer>, id: string) => fake.rows.get(id)?.event as TeamEvent;

/** What the save route publishes for the server's copy (checkSnapshot's public copy: toPublic). */
export function publishedCopy(fake: ReturnType<typeof fakeServer>, id: string): Record<string, unknown> {
  const checked = checkSnapshot(id, serverCopy(fake, id));
  if (!checked.ok) throw new Error(`the server copy would be refused: ${checked.message}`);
  return checked.publicCopy as unknown as Record<string, unknown>;
}

/** The phone's copy now. */
export function held(p: { event: { current(): { t: TeamEvent } | null } }): TeamEvent {
  const copy = p.event.current();
  if (!copy) throw new Error("the phone holds no copy");
  return copy.t;
}

/** A copy with clocks and random ids taken out, to compare two runs of the same steps. */
export function shape(e: TeamEvent) {
  return {
    ...e,
    id: "-",
    updatedAt: 0,
    ...(e.cancelled ? { cancelled: { ...e.cancelled, at: 0 } } : {}),
    teams: e.teams.map((t) => ({ ...t, id: "-", createdAt: 0 })),
  };
}
