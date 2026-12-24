// What this phone last knew about each sign-up (lib/my-signups.ts Seen): the event's name and
// date, the status and when it was checked. My sign-ups shows it straight away and while
// offline, and keeps a row for a sign-up cancelled here after its code is removed.
// Nothing secret is kept here (no code), but the app's only store is the device's secure store
// (lib/device-store.ts), so it lives there too, one value per event plus a list of event ids.
// Pure: the store is passed in, so tests run it with a stand-in.

import { EventId } from "@runout/api/contract";
import { MAX_EVENT_NAME, type RowStatus, type Seen } from "./my-signups.ts";
import { chunkedStorage, type KeyStore } from "./session-store.ts";
import { MAX_NAME } from "./signup-codes.ts";

const INDEX = "runout:signups-seen";
const entryKey = (eventId: string) => `runout_signup_seen.${eventId}`;

const STATUSES: readonly RowStatus[] = ["confirmed", "waiting", "playing", "no-spot", "cancelled", "removed", "called-off", "finished", "gone", "not-found"];

const isIso = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));
const textOrNull = (s: unknown, max: number) => (typeof s === "string" && s ? s.slice(0, max) : null);

function parse(raw: string | null, eventId: string): Seen | null {
  if (!raw) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof x !== "object" || x === null) return null;
  const e = x as Record<string, unknown>;
  if (e.eventId !== eventId || typeof e.playerName !== "string" || !STATUSES.includes(e.status as RowStatus)) return null;
  return {
    eventId,
    eventName: textOrNull(e.eventName, MAX_EVENT_NAME),
    date: textOrNull(e.date, 40),
    playerName: e.playerName.slice(0, MAX_NAME),
    status: e.status as RowStatus,
    checkedAt: isIso(e.checkedAt) ? e.checkedAt : null,
  };
}

const readIndex = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const ids = JSON.parse(raw) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && EventId.safeParse(id).success) : [];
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

export function createSeenStore(store: KeyStore) {
  const index = chunkedStorage(store);
  const ids = async () => readIndex(await index.getItem(INDEX));
  const get = async (eventId: string): Promise<Seen | null> => {
    if (!EventId.safeParse(eventId).success) return null;
    return parse(await store.getItemAsync(entryKey(eventId)), eventId);
  };

  return {
    get,

    /** Saves what was last known about one sign-up, replacing the earlier one. */
    put(seen: Seen): Promise<Seen> {
      if (!EventId.safeParse(seen.eventId).success) throw new TypeError("Not an event id");
      const saved: Seen = {
        eventId: seen.eventId,
        eventName: seen.eventName ? seen.eventName.slice(0, MAX_EVENT_NAME) : null,
        date: seen.date ? seen.date.slice(0, 40) : null,
        playerName: seen.playerName.slice(0, MAX_NAME),
        status: seen.status,
        checkedAt: seen.checkedAt && isIso(seen.checkedAt) ? new Date(seen.checkedAt).toISOString() : null,
      };
      return serial(store, async () => {
        await store.setItemAsync(entryKey(saved.eventId), JSON.stringify(saved));
        const list = await ids();
        if (!list.includes(saved.eventId)) await index.setItem(INDEX, JSON.stringify([...list, saved.eventId]));
        return saved;
      });
    },

    remove(eventId: string): Promise<void> {
      return serial(store, async () => {
        const list = await ids();
        if (list.includes(eventId)) await index.setItem(INDEX, JSON.stringify(list.filter((id) => id !== eventId)));
        if (EventId.safeParse(eventId).success) await store.deleteItemAsync(entryKey(eventId));
      });
    },

    /** Everything remembered. Entries that are missing or broken are left out. */
    async list(): Promise<Seen[]> {
      const found = await Promise.all((await ids()).map(get));
      return found.filter((e): e is Seen => e !== null);
    },
  };
}

export type SeenStore = ReturnType<typeof createSeenStore>;
