// The league codes held on this phone: a captain code (runs a team), the team's join code (so
// a captain can share the invite again), a player's roster row and leave code. The server shows each once, so they live in the device's secure store, never
// plain app storage, and only leave the phone in a call to the Runout server about that team.
// PL8 (tests/pl8-contract.md, line 3). Pure (the store is passed in) so tests run it with a
// stand-in. Screens get one through appLeagueDeps() (app-deps.ts).

import { chunkedStorage, type KeyStore } from "../../lib/session-store.ts";

export type TeamCode = {
  leagueId: string;
  seasonId: string;
  teamId: string;
  teamName: string;
  role: "captain" | "player";
  captainCode?: string;
  rosterId?: string;
  leaveCode?: string;
  /** The name the leave code's player joined with, kept beside it so the Leave card can name them. */
  playerName?: string;
  /** The team's join code, kept by the captain who made it or made a new one here. */
  joinCode?: string;
  /** When it was saved here (ISO 8601). */
  at: string;
};

/** Team names are cut to this many characters, so one entry stays well under the store's 2 KB guidance. */
export const MAX_TEAM_NAME = 200;
/** The same for the player's name kept with a leave code. */
export const MAX_PLAYER_NAME = 100;

const INDEX = "runout:league-teams";
/** Ids are UUIDs; anything else could put a character the secure store refuses into a key. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Codes are UUIDs or URL-safe text; a longer or odder value isn't one the server made. */
const CODE = /^[A-Za-z0-9_-]{8,64}$/;
const CODE_FIELDS = ["captainCode", "leaveCode", "joinCode"] as const;
const entryKey = (teamId: string) => `runout_league-team.${teamId}`;

const isIso = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));
const isId = (s: unknown): s is string => typeof s === "string" && ID.test(s);
const isCode = (s: unknown): s is string => typeof s === "string" && CODE.test(s);

/** The entry with no empty optional fields, so what is put and what is read compare equal. */
function clean(e: TeamCode): TeamCode {
  const out: TeamCode = {
    leagueId: e.leagueId,
    seasonId: e.seasonId,
    teamId: e.teamId,
    teamName: e.teamName.trim().slice(0, MAX_TEAM_NAME),
    role: e.role,
    at: e.at,
  };
  if (e.captainCode) out.captainCode = e.captainCode;
  if (e.rosterId) out.rosterId = e.rosterId;
  if (e.leaveCode) out.leaveCode = e.leaveCode;
  // Only shown on the Leave card, so a name that isn't text is dropped, never a reason to lose the codes.
  const player = typeof e.playerName === "string" ? e.playerName.trim().slice(0, MAX_PLAYER_NAME) : "";
  if (player) out.playerName = player;
  if (e.joinCode) out.joinCode = e.joinCode;
  return out;
}

/** The entry if it is whole and well formed, else null. */
function parse(raw: string | null, teamId: string): TeamCode | null {
  if (!raw) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    // Unreadable: counts as nothing held.
    return null;
  }
  if (typeof x !== "object" || x === null) return null;
  const e = x as Record<string, unknown>;
  if (e.teamId !== teamId || !isId(e.leagueId) || !isId(e.seasonId) || typeof e.teamName !== "string" || !isIso(e.at)) return null;
  if (e.role !== "captain" && e.role !== "player") return null;
  for (const k of CODE_FIELDS) if (e[k] !== undefined && !isCode(e[k])) return null;
  if (e.rosterId !== undefined && !isId(e.rosterId)) return null;
  return clean(e as unknown as TeamCode);
}

const readIndex = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const ids = JSON.parse(raw) as unknown;
    return Array.isArray(ids) ? ids.filter(isId) : [];
  } catch {
    // A broken list: start again from nothing rather than guess.
    return [];
  }
};

// One queue per store, so two changes at once can't both read the list and drop each other's entry.
const queues = new WeakMap<KeyStore, Promise<unknown>>();
function serial<T>(store: KeyStore, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(store) ?? Promise.resolve()).then(work, work);
  queues.set(
    store,
    run.catch(() => undefined),
  );
  return run;
}

/** What update() may change on a team already held here. */
export type Updatable = Partial<Pick<TeamCode, "teamName" | "joinCode">>;

/** What drop() may forget; the team's ids, name and time always stay. */
export type Droppable = "captainCode" | "rosterId" | "leaveCode" | "playerName" | "joinCode";

export function createTeamCodes(store: KeyStore): {
  list(): Promise<TeamCode[]>;
  get(teamId: string): Promise<TeamCode | null>;
  put(entry: TeamCode): Promise<TeamCode>;
  remove(teamId: string): Promise<void>;
  drop(teamId: string, fields: readonly Droppable[]): Promise<TeamCode | null>;
  update(teamId: string, change: Updatable): Promise<TeamCode | null>;
} {
  // The list of team ids can outgrow one secure store value, so it is kept in parts.
  const index = chunkedStorage(store);
  const ids = async () => readIndex(await index.getItem(INDEX));
  const get = async (teamId: string): Promise<TeamCode | null> => (isId(teamId) ? parse(await store.getItemAsync(entryKey(teamId)), teamId) : null);

  return {
    get,

    /**
     * Saves what is new about a team, merged into what this phone already holds for it (a
     * captain code added later keeps the leave code). Throws on an id or code that isn't well
     * formed: that is a bug in the caller.
     */
    put(entry: TeamCode): Promise<TeamCode> {
      if (!isId(entry.teamId) || !isId(entry.leagueId) || !isId(entry.seasonId)) throw new TypeError("Not a team");
      if (entry.rosterId !== undefined && !isId(entry.rosterId)) throw new TypeError("Not a roster id");
      for (const k of CODE_FIELDS) if (entry[k] !== undefined && !isCode(entry[k])) throw new TypeError("Not a league code");
      return serial(store, async () => {
        const old = await get(entry.teamId);
        const fresh = clean({ ...entry, at: isIso(entry.at) ? new Date(entry.at).toISOString() : new Date().toISOString() });
        const merged = clean({ ...old, ...fresh });
        // Holding the captain code makes this phone a captain's, whatever else is saved later.
        if (merged.captainCode) merged.role = "captain";
        // The entry first, then the list: a stop half way leaves an entry that get() still finds.
        await store.setItemAsync(entryKey(merged.teamId), JSON.stringify(merged));
        const list = await ids();
        if (!list.includes(merged.teamId)) await index.setItem(INDEX, JSON.stringify([...list, merged.teamId]));
        return merged;
      });
    },

    /**
     * Forgets some of what is held for a team and keeps the rest: a leave code after the
     * captain took that player off, say. Answers what is left, or null when nothing was held.
     */
    /**
     * Changes only the named fields, read and written in the same queue as put() and drop(), so
     * two calls that finish in either order can't write back each other's old values (a rename
     * finishing after a new join link keeps the new link). Null when nothing is held for the team.
     */
    update(teamId: string, change: Updatable): Promise<TeamCode | null> {
      if (change.joinCode !== undefined && !isCode(change.joinCode)) throw new TypeError("Not a league code");
      return serial(store, async () => {
        const old = await get(teamId);
        if (!old) return null;
        const kept = clean({ ...old, ...(change.teamName !== undefined ? { teamName: change.teamName } : {}), ...(change.joinCode !== undefined ? { joinCode: change.joinCode } : {}) });
        await store.setItemAsync(entryKey(teamId), JSON.stringify(kept));
        return kept;
      });
    },
    drop(teamId: string, fields: readonly Droppable[]): Promise<TeamCode | null> {
      return serial(store, async () => {
        const old = await get(teamId);
        if (!old) return null;
        const left: TeamCode = { ...old };
        for (const f of fields) delete left[f];
        if (!left.captainCode && left.role === "captain") left.role = "player";
        const kept = clean(left);
        await store.setItemAsync(entryKey(teamId), JSON.stringify(kept));
        return kept;
      });
    },

    /** Forgets a team on this phone (after leaving it, or when the player asks). */
    remove(teamId: string): Promise<void> {
      return serial(store, async () => {
        const list = await ids();
        if (list.includes(teamId)) await index.setItem(INDEX, JSON.stringify(list.filter((id) => id !== teamId)));
        if (isId(teamId)) await store.deleteItemAsync(entryKey(teamId));
      });
    },

    /** Every team held here, newest first. Entries that are missing or broken are left out. */
    async list(): Promise<TeamCode[]> {
      const found = await Promise.all((await ids()).map(get));
      return found.filter((e): e is TeamCode => e !== null).sort((a, b) => b.at.localeCompare(a.at));
    },
  };
}

export type TeamCodes = ReturnType<typeof createTeamCodes>;
