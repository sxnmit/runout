// The private codes of the sign-ups made on this phone. A code sees and cancels one sign-up
// (SignupReply in packages/api/src/contract.ts), so it is the player's secret: it lives in
// the device's secure store, never plain app storage, and never leaves the phone except in
// a call to the Runout server about that sign-up.
// The sign-up screen puts one; My sign-ups and the event screen read them.
// Pure (the store is passed in) so tests run it with a stand-in. Screens use
// `createSignupCodes(deviceStore())` (lib/device-store.ts).

import { EventId } from "@runout/api/contract";
import { isSignupCode } from "@runout/domain/signup";
import { chunkedStorage, type KeyStore } from "./session-store.ts";

/** One sign-up made on this phone. */
export type SignupCode = {
  eventId: string;
  /** The sign-up's private code: 32 hex characters. */
  code: string;
  /** The name it was made under, as typed, to show in the list. */
  name: string;
  /** When it was saved here (ISO 8601). */
  at: string;
};

/** Names are cut to this many characters, so one entry stays well under the store's 2 KB guidance. */
export const MAX_NAME = 200;

const INDEX = "runout:signups";
const entryKey = (eventId: string) => `runout_signup.${eventId}`;

const isIsoDate = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));

/** The entry if it is whole and well formed, else null. */
function parse(raw: string | null, eventId: string): SignupCode | null {
  if (!raw) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof x !== "object" || x === null) return null;
  const e = x as Record<string, unknown>;
  if (e.eventId !== eventId || !isSignupCode(e.code) || typeof e.name !== "string" || !isIsoDate(e.at)) return null;
  return { eventId, code: e.code, name: e.name, at: e.at };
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

export function createSignupCodes(store: KeyStore) {
  // The list of event ids can outgrow one secure store value, so it is kept in parts.
  const index = chunkedStorage(store);
  const ids = async () => readIndex(await index.getItem(INDEX));
  const get = async (eventId: string): Promise<SignupCode | null> => {
    if (!EventId.safeParse(eventId).success) return null;
    return parse(await store.getItemAsync(entryKey(eventId)), eventId);
  };

  return {
    /** The saved sign-up for this event, or null. */
    get,

    /**
     * Saves a sign-up, replacing this event's earlier one (one code per event per phone).
     * Throws on an event id or code that isn't well formed: that is a bug in the caller.
     */
    put(entry: { eventId: string; code: string; name: string; at?: string }): Promise<SignupCode> {
      if (!EventId.safeParse(entry.eventId).success) throw new TypeError("Not an event id");
      if (!isSignupCode(entry.code)) throw new TypeError("Not a sign-up code");
      const saved: SignupCode = {
        eventId: entry.eventId,
        code: entry.code,
        name: entry.name.trim().slice(0, MAX_NAME),
        at: entry.at && isIsoDate(entry.at) ? new Date(entry.at).toISOString() : new Date().toISOString(),
      };
      return serial(store, async () => {
        // The entry first, then the list: a stop half way leaves a code that get() still finds.
        await store.setItemAsync(entryKey(saved.eventId), JSON.stringify(saved));
        const list = await ids();
        if (!list.includes(saved.eventId)) await index.setItem(INDEX, JSON.stringify([...list, saved.eventId]));
        return saved;
      });
    },

    /** Forgets this event's sign-up on this phone (after a cancel, or when the player asks). */
    remove(eventId: string): Promise<void> {
      return serial(store, async () => {
        const list = await ids();
        if (list.includes(eventId)) await index.setItem(INDEX, JSON.stringify(list.filter((id) => id !== eventId)));
        if (EventId.safeParse(eventId).success) await store.deleteItemAsync(entryKey(eventId));
      });
    },

    /** Every saved sign-up, newest first. Entries that are missing or broken are left out. */
    async list(): Promise<SignupCode[]> {
      const found = await Promise.all((await ids()).map(get));
      return found.filter((e): e is SignupCode => e !== null).sort((a, b) => b.at.localeCompare(a.at));
    },
  };
}

export type SignupCodes = ReturnType<typeof createSignupCodes>;
