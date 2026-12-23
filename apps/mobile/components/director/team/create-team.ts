// DMS7 create a team event on the phone, without React: the web's "Team event" create
// (apps/events/app/page.tsx): createTeamEvent({ name, date }), a new key, kept on this phone as
// unsent at rev 0, then the team shell opens it and its open() sends the first save (the web
// leaves the first save to the director screen too, so the two never race).
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/create-team.ts".
// STUB: test-first commit. Every function throws until the Builder fills it in.

import type { Rng } from "@runout/domain/engine";
import type { DirectorStore } from "../../../lib/director/store.ts";

const notBuilt = (what: string): never => {
  throw new Error(`DMS7: ${what} is not built yet`);
};

/** The create form's words. */
export const TEAM_CREATE: { kindLabel: string; nameLabel: string; dateLabel: string; defaultName: string; note: string; button: string } = {} as never;

/** This phone couldn't keep the new event (DMS1's store.save answered false). */
export const TEAM_NO_ROOM = "";

export type CreateTeamResult = { ok: true; id: string; path: string } | { ok: false; message: string };

/**
 * Makes the event with createTeamEvent (`rng` for its id), keeps it with a key from `newKey`
 * (@runout/domain/random in the app), rev 0, unsent, no undo. Sends nothing. `path` is
 * directorPath(id, "team").
 */
export async function createTeam(deps: { store: DirectorStore; rng: Rng; newKey: () => string }, init: { name: string; date: string }): Promise<CreateTeamResult> {
  void deps;
  void init;
  return notBuilt("createTeam");
}
