// GET /api/v1/events/:id/rev reads one number, and the edge caches it for 2
// seconds by the full address. Addresses that differ only in ways the server
// does not see (an empty query, "?&") may each miss the edge cache, so the
// server instance remembers each event's revision for REV_MEMO_MS and lets
// requests that arrive while a read is running share that read. An entry is
// dated when its read starts, so a remembered revision is never older than
// REV_MEMO_MS, however long the read took. The number of database reads is
// then bounded per instance and event, whatever the address (issue #213). The
// numbers are in limit-numbers.ts.

import type { Store } from "@runout/db/server";
import { REV_MEMO_EVENTS, REV_MEMO_MS } from "./limit-numbers.ts";

/** `readAt` is when the read started, set once it has answered; null while it runs. */
type Entry = { value: Promise<number | null>; readAt: number | null };

export type RevMemo = {
  /** The event's revision: remembered if its read started less than REV_MEMO_MS ago, the running read if one is running, otherwise a new read. */
  read(id: string, now: () => number): Promise<number | null>;
  /** Forgets the event, after this instance saved it, so the next read is new. */
  forget(id: string): void;
};

export function revMemo(store: Store, { ttlMs = REV_MEMO_MS, maxEvents = REV_MEMO_EVENTS } = {}): RevMemo {
  const entries = new Map<string, Entry>();
  return {
    read(id, now) {
      const known = entries.get(id);
      if (known && (known.readAt === null || now() - known.readAt < ttlMs)) return known.value;
      const started = now();
      const entry: Entry = { value: store.readRev(id), readAt: null };
      entries.delete(id);
      entries.set(id, entry);
      // A Map keeps insertion order, so the first key is the event read longest ago.
      if (entries.size > maxEvents) entries.delete(entries.keys().next().value as string);
      entry.value.then(
        () => {
          // Dated from the read's start, so a slow read is not kept past REV_MEMO_MS of its own age.
          // Only the entry still in place is dated: a save on this instance, or a newer read, replaced it.
          if (entries.get(id) === entry) entry.readAt = started;
        },
        () => {
          // A failed read is never remembered: the requests sharing it fail, the next one reads again.
          if (entries.get(id) === entry) entries.delete(id);
        },
      );
      return entry.value;
    },
    forget(id) {
      entries.delete(id);
    },
  };
}
