// The leagues this phone may run (docs/decisions/0043-league-operator-on-phone.md). Only a
// device key that Get my events back handed this phone (0041) is kept, in the secure store,
// with the account that was signed in when it came back (D-P01, D-P02). A raw operator key is
// never kept: put() refuses anything that isn't a device key. A key only leaves the phone in a
// call to the Runout server about that league. Pure (the store is passed in) so Node tests run it.

import { isDeviceKey } from "@runout/domain/access";
import { chunkedStorage, type KeyStore } from "../../lib/session-store.ts";

export type OperatorKey = {
  leagueId: string;
  leagueName: string;
  /** A device key (rk1_...), never the league's own operator key. */
  key: string;
  /** The Supabase user id signed in when the key came back. Only that account sees the league. */
  accountId: string;
  /** When it was kept here (ISO 8601). */
  at: string;
};

/** League names are cut to this many characters, so one entry stays well under the store's 2 KB guidance. */
export const MAX_LEAGUE_NAME = 200;

const INDEX = "runout:league-operator";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const entryKey = (leagueId: string) => `runout_league-operator.${leagueId}`;

const isId = (s: unknown): s is string => typeof s === "string" && ID.test(s);
const isIso = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));

function parse(raw: string | null, leagueId: string): OperatorKey | null {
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
  if (e.leagueId !== leagueId || !isDeviceKey(e.key) || !isId(e.accountId) || typeof e.leagueName !== "string" || !isIso(e.at)) return null;
  return { leagueId, leagueName: e.leagueName.slice(0, MAX_LEAGUE_NAME), key: e.key, accountId: e.accountId, at: e.at };
}

const readIndex = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const ids = JSON.parse(raw) as unknown;
    return Array.isArray(ids) ? ids.filter(isId) : [];
  } catch {
    return [];
  }
};

// One queue per store, so two changes at once can't drop each other's entry from the list.
const queues = new WeakMap<KeyStore, Promise<unknown>>();
function serial<T>(store: KeyStore, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(store) ?? Promise.resolve()).then(work, work);
  queues.set(
    store,
    run.catch(() => undefined),
  );
  return run;
}

export function createOperatorKeys(store: KeyStore) {
  const index = chunkedStorage(store);
  const ids = async () => readIndex(await index.getItem(INDEX));
  const get = async (leagueId: string): Promise<OperatorKey | null> => (isId(leagueId) ? parse(await store.getItemAsync(entryKey(leagueId)), leagueId) : null);

  return {
    get,

    /** Keeps a device key for a league (replacing the one held). Throws on anything that isn't one: a bug in the caller. */
    put(entry: OperatorKey): Promise<OperatorKey> {
      if (!isId(entry.leagueId) || !isId(entry.accountId)) throw new TypeError("Not a league");
      if (!isDeviceKey(entry.key)) throw new TypeError("Only a device key is kept for a league");
      return serial(store, async () => {
        const kept: OperatorKey = {
          leagueId: entry.leagueId,
          leagueName: entry.leagueName.trim().slice(0, MAX_LEAGUE_NAME),
          key: entry.key,
          accountId: entry.accountId,
          at: isIso(entry.at) ? new Date(entry.at).toISOString() : new Date().toISOString(),
        };
        await store.setItemAsync(entryKey(kept.leagueId), JSON.stringify(kept));
        const list = await ids();
        if (!list.includes(kept.leagueId)) await index.setItem(INDEX, JSON.stringify([...list, kept.leagueId]));
        return kept;
      });
    },

    /** Changes only the name kept beside the key (after a rename). */
    rename(leagueId: string, leagueName: string): Promise<OperatorKey | null> {
      return serial(store, async () => {
        const old = await get(leagueId);
        if (!old) return null;
        const kept = { ...old, leagueName: leagueName.trim().slice(0, MAX_LEAGUE_NAME) };
        await store.setItemAsync(entryKey(leagueId), JSON.stringify(kept));
        return kept;
      });
    },

    /** Forgets a league on this phone (deleted, or its key stopped working and the person said so). */
    remove(leagueId: string): Promise<void> {
      return serial(store, async () => {
        const list = await ids();
        if (list.includes(leagueId)) await index.setItem(INDEX, JSON.stringify(list.filter((id) => id !== leagueId)));
        if (isId(leagueId)) await store.deleteItemAsync(entryKey(leagueId));
      });
    },

    /** Forgets every league kept here for an account (the account was deleted on this phone). Others' stay. */
    forgetAccount(accountId: string): Promise<number> {
      return serial(store, async () => {
        const list = await ids();
        const gone: string[] = [];
        for (const id of list) {
          const held = await get(id);
          if (held?.accountId === accountId) {
            await store.deleteItemAsync(entryKey(id));
            gone.push(id);
          }
        }
        if (gone.length) await index.setItem(INDEX, JSON.stringify(list.filter((id) => !gone.includes(id))));
        return gone.length;
      });
    },

    /** Every league held here, newest first. Missing or broken entries are left out. */
    async list(): Promise<OperatorKey[]> {
      const found = await Promise.all((await ids()).map(get));
      return found.filter((e): e is OperatorKey => e !== null).sort((a, b) => b.at.localeCompare(a.at));
    },
  };
}

export type OperatorKeys = ReturnType<typeof createOperatorKeys>;

/**
 * The key this phone may use for a league right now: only while the account that got it is
 * signed in (D-P02). Null when signed out, signed in as someone else, or nothing is held.
 */
export function keyFor(held: OperatorKey | null, signedInAs: string | null): string | null {
  if (!held || !signedInAs || held.accountId !== signedInAs) return null;
  return held.key;
}

/** The leagues the signed-in account may run here; none when nobody is signed in. */
export function runnable(held: readonly OperatorKey[], signedInAs: string | null): OperatorKey[] {
  if (!signedInAs) return [];
  return held.filter((h) => h.accountId === signedInAs);
}
