// The events opened on this phone, newest first, so Home can offer them again (journey P3,
// find an event again). Kept only on the phone, in the device store, and never sent anywhere:
// Home draws the list from what is saved here, without asking the server about it.
// The event screen notes an event when it opens (app/event/[id]/_layout.tsx); Home reads and
// clears. Pure (the store is passed in) so tests run it with a stand-in. Screens use
// `createRecentEvents(deviceStore())` (lib/device-store.ts).

import { EventId } from "@runout/api/contract";
import { chunkedStorage, type KeyStore } from "./session-store.ts";

/** One event opened on this phone. */
export type RecentEvent = {
  eventId: string;
  /** The event's name when the phone learned it, else null (shown as "Event <id>"). */
  name: string | null;
  /** The event's day as the director set it (YYYY-MM-DD), else null. */
  date: string | null;
  /** When it was last opened here (ISO 8601). */
  at: string;
};

/** Enough to find last month's events again, small enough to read in one go. */
export const MAX_RECENT = 20;
/** Names are cut to this many characters. */
export const MAX_NAME = 200;

const KEY = "runout:recent-events";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isIsoDate = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));

/** The saved entries that are whole and well formed, newest first, one per event. */
function parse(raw: string | null): RecentEvent[] {
  if (!raw) return [];
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    // A broken list (a stop half way, an older app) is treated as empty, never shown half read.
    return [];
  }
  if (!Array.isArray(x)) return [];
  const seen = new Set<string>();
  const out: RecentEvent[] = [];
  for (const item of x) {
    if (typeof item !== "object" || item === null) continue;
    const e = item as Record<string, unknown>;
    if (typeof e.eventId !== "string" || !EventId.safeParse(e.eventId).success || !isIsoDate(e.at) || seen.has(e.eventId)) continue;
    seen.add(e.eventId);
    out.push({
      eventId: e.eventId,
      name: typeof e.name === "string" && e.name.trim() ? e.name.trim().slice(0, MAX_NAME) : null,
      date: typeof e.date === "string" && DAY.test(e.date) ? e.date : null,
      at: e.at,
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_RECENT);
}

// One queue per store, so two notes at once can't both read the list and drop each other's entry.
const queues = new WeakMap<KeyStore, Promise<unknown>>();
function serial<T>(store: KeyStore, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(store) ?? Promise.resolve()).then(work, work);
  queues.set(
    store,
    run.catch(() => undefined),
  );
  return run;
}

export function createRecentEvents(store: KeyStore, now: () => Date = () => new Date()) {
  // The list can outgrow one secure store value, so it is kept in parts.
  const storage = chunkedStorage(store);
  const read = async () => parse(await storage.getItem(KEY));

  return {
    /** Every saved event, newest first. */
    list: read,

    /**
     * Notes that an event was opened: it moves to the top. A name or day given here replaces
     * the saved one; one left out keeps it. An id that isn't an event id is ignored (a mistyped
     * link), so a screen can call this with whatever it was opened with.
     */
    note(entry: { eventId: string; name?: string | null; date?: string | null }): Promise<RecentEvent | null> {
      if (!EventId.safeParse(entry.eventId).success) return Promise.resolve(null);
      return serial(store, async () => {
        const list = await read();
        const before = list.find((e) => e.eventId === entry.eventId);
        const name = entry.name === undefined || entry.name === null || !entry.name.trim() ? (before?.name ?? null) : entry.name.trim().slice(0, MAX_NAME);
        const date = entry.date === undefined || entry.date === null || !DAY.test(entry.date) ? (before?.date ?? null) : entry.date;
        const saved: RecentEvent = { eventId: entry.eventId, name, date, at: now().toISOString() };
        const next = [saved, ...list.filter((e) => e.eventId !== entry.eventId)].slice(0, MAX_RECENT);
        await storage.setItem(KEY, JSON.stringify(next));
        return saved;
      });
    },

    /** Fills in an event's name and day without moving it (the server answered after the note). */
    describe(eventId: string, about: { name: string | null; date: string | null }): Promise<void> {
      return serial(store, async () => {
        const list = await read();
        const i = list.findIndex((e) => e.eventId === eventId);
        if (i < 0) return;
        const e = list[i];
        const name = about.name && about.name.trim() ? about.name.trim().slice(0, MAX_NAME) : e.name;
        const date = about.date && DAY.test(about.date) ? about.date : e.date;
        if (name === e.name && date === e.date) return;
        list[i] = { ...e, name, date };
        await storage.setItem(KEY, JSON.stringify(list));
      });
    },

    /** Forgets every recent event on this phone. */
    clear(): Promise<void> {
      return serial(store, () => storage.removeItem(KEY));
    },
  };
}

export type RecentEvents = ReturnType<typeof createRecentEvents>;
