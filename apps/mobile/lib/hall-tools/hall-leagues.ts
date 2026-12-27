// "Leagues listed at your hall" on the phone's hall page editor (/venues/manage/hall/<id>): the
// leagues that name this hall, for its owner to take a wrong one off. The same routes, words and
// steps as the web's card (apps/events/lib/leagues/hall-leagues.ts, @runout/api/hall-leagues):
//   GET    /api/v1/leagues/halls/:hallId   sign-in: the hall page's owner gets the list; anyone else a 404
//   DELETE /api/v1/leagues/:leagueId/hall  sign-in, no key: the hall's owner takes the league off it
// Remove only asks; the confirm sheet's button sends, once. Anyone but the owner sees no card at
// all (the server's 404 or 403), and a sign-out or a switch to someone else clears the list.

import { hallLeaguesPath, removedNote, removeWarning, type HallLeague } from "@runout/api/hall-leagues";
import { route, type ApiCall } from "../api.ts";
import { problemOf, type HallDeps } from "./common.ts";

export type HallLeaguesState = {
  /** loading: the first read; hidden: not this hall's owner (or signed out), so nothing is drawn. */
  kind: "loading" | "hidden" | "ready" | "failed";
  leagues: HallLeague[];
  /** The league whose Remove is waiting for a yes. */
  asking: string | null;
  /** The league being removed. */
  sending: string | null;
  said: string | null;
  problem: string | null;
};

export const HALL_LEAGUES_START: HallLeaguesState = { kind: "loading", leagues: [], asking: null, sending: null, said: null, problem: null };

export const leaguesAt = (hallId: string) => `/leagues${hallLeaguesPath(hallId)}`;
export const leagueHall = (leagueId: string) => route`/leagues/${leagueId}/hall`;

/** The confirm sheet's words for the league being asked about. */
export const removeSheet = (l: HallLeague) => ({ title: `Remove ${l.name}?`, body: removeWarning(l.name), confirm: "Yes, remove it", busy: "Removing", keep: "Keep it" });

export function createHallLeagues(deps: HallDeps & { hallId: string }, emit: (s: HallLeaguesState) => void) {
  let state: HallLeaguesState = deps.signInOn ? HALL_LEAGUES_START : { ...HALL_LEAGUES_START, kind: "hidden" };
  let gen = 0;
  const set = (patch: Partial<HallLeaguesState>) => {
    state = { ...state, ...patch };
    emit(state);
  };

  async function load(): Promise<void> {
    if (!deps.signInOn) return emit(state);
    const g = gen;
    const r: ApiCall<{ leagues: HallLeague[] }> = await deps.api.get<{ leagues: HallLeague[] }>(leaguesAt(deps.hallId), { auth: "required" });
    if (g !== gen) return;
    if (r.ok) return set({ kind: "ready", leagues: r.data.leagues });
    // Not this hall's owner, no such hall, or signed out: the card isn't theirs, so it isn't drawn.
    if (r.code === "not-found" || r.code === "forbidden" || r.code === "not-signed-in") return set({ kind: "hidden", leagues: [], asking: null });
    // A failed read keeps what was shown before, with the reason.
    set({ kind: state.kind === "ready" ? "ready" : "failed", problem: r.message });
  }

  /** Opens the confirm sheet for one league. Sends nothing. */
  function ask(leagueId: string) {
    if (state.sending !== null || !state.leagues.some((l) => l.id === leagueId)) return;
    set({ asking: leagueId, said: null, problem: null });
  }

  function cancel() {
    if (state.sending === null) set({ asking: null });
  }

  /** Sends the remove for the league asked about, once; true when the server took it off. */
  async function confirm(): Promise<boolean> {
    const league = state.leagues.find((l) => l.id === state.asking);
    if (!league || state.sending !== null) return false;
    const g = gen;
    set({ sending: league.id, problem: null, said: null });
    const r = await deps.api.delete<{ hall: null }>(leagueHall(league.id), undefined, { auth: "required" });
    if (g !== gen) return false;
    if (!r.ok) {
      set({ sending: null, problem: problemOf(r).message });
      return false;
    }
    set({ sending: null, asking: null, leagues: state.leagues.filter((l) => l.id !== league.id), said: removedNote(league.name) });
    // Read again so the list matches the server (another owner may have changed it too).
    const said = state.said;
    await load();
    if (g === gen) set({ said });
    return true;
  }

  /** Someone signed in or out: nothing of the last person's list stays. */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    set({ ...HALL_LEAGUES_START });
    await load();
  }

  return { load, ask, cancel, confirm, reset, state: () => state };
}

export type HallLeaguesController = ReturnType<typeof createHallLeagues>;
