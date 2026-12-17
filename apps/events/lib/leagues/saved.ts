// The league keys and codes this device holds (docs/specs/leagues.md, D-B05):
// an operator key, a captain code, a player's leave code. Each is shown once
// by the server, so the screens keep them here, like a director's event key.
// Pure functions over a Storage-like object, so they run in node tests.

export type SavedLeague = { id: string; name: string; key: string };
export type SavedTeam = {
  leagueId: string;
  seasonId: string;
  teamId: string;
  name: string;
  /** Captains only. */
  captainCode?: string;
  /** The team's join code as last made on this device (captains only). */
  joinCode?: string;
  /** A player's own roster row and leave code. */
  rosterId?: string;
  leaveCode?: string;
  /** Fixtures whose result this device's captain entered, so the screen offers confirm only to the other side. */
  entered?: string[];
};
export type Saved = { leagues: SavedLeague[]; teams: SavedTeam[] };

export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

export const SAVED_KEY = "runout:leagues";
const EMPTY: Saved = { leagues: [], teams: [] };

const isText = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;

/** What this device holds; anything unreadable counts as nothing. */
export function readSaved(store: KeyValueStore | null): Saved {
  if (!store) return EMPTY;
  try {
    const raw = JSON.parse(store.getItem(SAVED_KEY) ?? "null") as Partial<Saved> | null;
    if (!raw || typeof raw !== "object") return EMPTY;
    const leagues = (Array.isArray(raw.leagues) ? raw.leagues : []).filter((l): l is SavedLeague => !!l && isText(l.id) && isText(l.key) && typeof l.name === "string");
    const teams = (Array.isArray(raw.teams) ? raw.teams : []).filter(
      (t): t is SavedTeam => !!t && isText(t.leagueId) && isText(t.seasonId) && isText(t.teamId) && typeof t.name === "string",
    );
    return { leagues, teams };
  } catch {
    return EMPTY;
  }
}

function write(store: KeyValueStore | null, saved: Saved): boolean {
  if (!store) return false;
  try {
    store.setItem(SAVED_KEY, JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

/** Keeps (or replaces) a league's operator key. False when the device can't store it. */
export function saveLeague(store: KeyValueStore | null, league: SavedLeague): boolean {
  const saved = readSaved(store);
  return write(store, { ...saved, leagues: [league, ...saved.leagues.filter((l) => l.id !== league.id)] });
}

export function forgetLeague(store: KeyValueStore | null, id: string): boolean {
  const saved = readSaved(store);
  return write(store, { ...saved, leagues: saved.leagues.filter((l) => l.id !== id) });
}

/** Merges what's new about a team into what the device already holds for it. */
export function saveTeam(store: KeyValueStore | null, team: SavedTeam): boolean {
  const saved = readSaved(store);
  const old = saved.teams.find((t) => t.teamId === team.teamId);
  const merged: SavedTeam = { ...old, ...team, entered: [...new Set([...(old?.entered ?? []), ...(team.entered ?? [])])] };
  return write(store, { ...saved, teams: [merged, ...saved.teams.filter((t) => t.teamId !== team.teamId)] });
}

export function forgetTeam(store: KeyValueStore | null, teamId: string): boolean {
  const saved = readSaved(store);
  return write(store, { ...saved, teams: saved.teams.filter((t) => t.teamId !== teamId) });
}

export const leagueKeyOf = (saved: Saved, leagueId: string) => saved.leagues.find((l) => l.id === leagueId)?.key ?? null;
export const teamOf = (saved: Saved, teamId: string) => saved.teams.find((t) => t.teamId === teamId) ?? null;

/** The browser's localStorage, or null on the server or when it is blocked. */
export function deviceStore(): KeyValueStore | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
