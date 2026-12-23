// DMS7 create a team event on the phone, without React: the web's "Team event" create
// (apps/events/app/page.tsx): createTeamEvent({ name, date }), a new key, kept on this phone as
// unsent at rev 0, then the team shell opens it and its open() sends the first save (the web
// leaves the first save to the director screen too, so the two never race).
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/create-team.ts".

import type { Rng } from "@runout/domain/engine";
import { createTeamEvent, teamDateProblem } from "@runout/domain/teams";
import { directorPath } from "../../../lib/director/events-here.ts";
import type { DirectorStore } from "../../../lib/director/store.ts";

/** The create form's words. */
export const TEAM_CREATE: { kindLabel: string; nameLabel: string; dateLabel: string; defaultName: string; note: string; button: string } = {
  kindLabel: "Team event",
  nameLabel: "Name",
  dateLabel: "Date",
  defaultName: "Team tournament",
  note: "Team size, fees, cap and prizes are set on the next screen.",
  button: "Create and open registration",
};

/** This phone couldn't keep the new event (DMS1's store.save answered false). */
export const TEAM_NO_ROOM = "This phone could not save the event. Free up storage, then try again.";

export type CreateTeamResult = { ok: true; id: string; path: string } | { ok: false; message: string };

/**
 * Makes the event with createTeamEvent (`rng` for its id), keeps it with a key from `newKey`
 * (@runout/domain/random in the app), rev 0, unsent, no undo. Sends nothing. A date that isn't
 * empty or a real YYYY-MM-DD day is refused with teamDateProblem's words, and nothing is kept. `path` is
 * directorPath(id, "team").
 */
export async function createTeam(deps: { store: DirectorStore; rng: Rng; newKey: () => string }, init: { name: string; date: string }): Promise<CreateTeamResult> {
  // The date is checked as the lives create form checks it: YYYY-MM-DD and a real day, or empty.
  const date = init.date.trim();
  const problem = teamDateProblem(date);
  if (problem) return { ok: false, message: problem };
  const e = createTeamEvent({ name: init.name, date }, deps.rng);
  const kept = await deps.store.save({ t: e, key: deps.newKey(), undo: [], rev: 0, unsent: true });
  if (!kept) return { ok: false, message: TEAM_NO_ROOM };
  return { ok: true, id: e.id, path: directorPath(e.id, "team") };
}
