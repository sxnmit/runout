// "Leagues listed at your hall" on a hall's edit page (/venues/manage/[id]):
// the leagues that name this hall, for its owner to take a wrong one off.
// Kept out of React so node tests run it. The server decides who sees the list
// and who may remove (0228's clear); this only reads, asks first and sends.
//
//   GET    /api/v1/leagues/halls/:hallId   sign-in: the hall page's owner gets the list; anyone else a 404
//   DELETE /api/v1/leagues/:leagueId/hall  sign-in, no key: the hall's owner takes the league off it

import { hallPath, type HallCall } from "./hall.ts";

/** A league that names the hall (packages/db/src/league/hall.ts HallLeague). */
export type HallLeague = { id: string; name: string; archived: boolean; through: "hall" | "venue" };

export const hallLeaguesPath = (hallId: string) => `/halls/${encodeURIComponent(hallId)}`;

/**
 * What the card shows. hidden: not the hall's owner (the server's 404), so the
 * card isn't drawn at all. asking: the league whose Remove is waiting for a
 * yes; sending: the league being removed. focus: where keyboard focus goes
 * once a question closes (a league's Remove button, or the card's heading when
 * no row is left to land on); null leaves it where it is.
 */
export type HallLeaguesState = {
  loading: boolean;
  hidden: boolean;
  leagues: HallLeague[];
  asking: string | null;
  sending: string | null;
  said: string;
  problem: string | null;
  focus: HallLeaguesFocus | null;
};

export type HallLeaguesFocus = { to: "row"; id: string } | { to: "heading" };

export const initialHallLeagues = (): HallLeaguesState => ({ loading: true, hidden: false, leagues: [], asking: null, sending: null, said: "", problem: null, focus: null });

/**
 * Where focus lands after a league is taken off: the row that came after it,
 * else the one before it, else the card's heading. Only rows still on the
 * list (after the reread) count.
 */
export function focusAfterRemove(before: HallLeague[], removedId: string, after: HallLeague[]): HallLeaguesFocus {
  const left = new Set(after.map((l) => l.id));
  const at = before.findIndex((l) => l.id === removedId);
  const next = before.slice(at + 1).find((l) => left.has(l.id));
  const prev = before
    .slice(0, Math.max(at, 0))
    .reverse()
    .find((l) => left.has(l.id));
  const land = at < 0 ? after[0] : (next ?? prev);
  return land ? { to: "row", id: land.id } : { to: "heading" };
}

/** What Remove does, said before the owner confirms. */
export const removeWarning = (name: string) =>
  `Remove ${name} from your hall? It stops showing at your hall in Leagues near you. The league itself, its seasons and teams stay as they are, and its operator can pick a hall again.`;

/** What the card says once the server has taken it off. */
export const removedNote = (name: string) => `${name} is off your hall. It no longer shows at your hall in Leagues near you.`;

/** The short tag beside a league in the list. */
export function leagueTag(l: Pick<HallLeague, "archived" | "through">): string {
  if (l.archived) return "Archived";
  // "venue": the league names the venue account linked to this hall. The hall
  // page's owner may not be on that account's staff, so the words don't say "your".
  return l.through === "venue" ? "Listed through the venue account linked to this hall" : "Listed at this hall";
}

/** The confirm guard: Remove only sends for the league that was asked about, once, while nothing else is being sent. */
export const mayConfirm = (s: HallLeaguesState, leagueId: string): boolean => s.asking === leagueId && s.sending === null;

/**
 * The card's controller: load, ask, cancel, confirm. emit gets every new
 * state. A failed remove keeps the league on the list with the server's words.
 */
export function hallLeagues(call: HallCall, hallId: string, signIn: string, emit: (s: HallLeaguesState) => void) {
  let state = initialHallLeagues();
  const set = (patch: Partial<HallLeaguesState>) => {
    state = { ...state, ...patch };
    emit(state);
  };

  const load = async () => {
    const r = await call<{ leagues: HallLeague[] }>("GET", hallLeaguesPath(hallId), { signIn });
    if (r.ok) return set({ loading: false, hidden: false, leagues: r.data.leagues });
    // Not this hall's owner (or no such hall): the card isn't theirs, so it isn't drawn.
    if (r.error.code === "not-found" || r.error.code === "forbidden") return set({ loading: false, hidden: true, leagues: [] });
    set({ loading: false, problem: r.error.message });
  };

  return {
    get state() {
      return state;
    },
    load,
    ask(leagueId: string) {
      // A second question can't open while a remove is on its way.
      if (state.sending !== null || !state.leagues.some((l) => l.id === leagueId)) return;
      set({ asking: leagueId, said: "", problem: null, focus: null });
    },
    cancel() {
      if (state.sending !== null || state.asking === null) return;
      // Keep it: focus goes back to that league's Remove button.
      set({ asking: null, focus: { to: "row", id: state.asking } });
    },
    /** Sends the remove only after ask() for the same league; true when the server took it off. */
    async confirm(leagueId: string): Promise<boolean> {
      if (!mayConfirm(state, leagueId)) return false;
      const league = state.leagues.find((l) => l.id === leagueId);
      if (!league) return false;
      set({ sending: leagueId, problem: null, said: "", focus: null });
      const r = await call<{ hall: null }>("DELETE", hallPath(leagueId), { signIn });
      if (!r.ok) {
        // The league stays, so focus goes back to its Remove button.
        set({ sending: null, asking: null, problem: r.error.message, focus: { to: "row", id: leagueId } });
        return false;
      }
      const before = state.leagues;
      set({ sending: null, asking: null, leagues: before.filter((l) => l.id !== leagueId), said: removedNote(league.name) });
      // Read the list again so it matches the server (another owner may have changed it too).
      const said = state.said;
      await load();
      // The row is gone: focus moves to the next row (or the heading), not the page body.
      set({ said, focus: focusAfterRemove(before, leagueId, state.leagues) });
      return true;
    },
  };
}
