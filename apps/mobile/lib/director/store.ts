// The director's events on this phone. The event copy (with its undo steps) goes in the copy
// store; the director key goes ONLY in the key store (the device's secure store), under
// keyName(id). The key is never written into the copy store, the list, a log or an address.
// Pure: both stores are passed in, so tests run it with stand-ins. Contract:
// apps/mobile/tests/dms1-contract.md, "lib/director/store.ts".

import { UNDO_DEPTH, type Saved, type Stored } from "@runout/domain/director/save-state";
import type { KeyStore } from "../session-store.ts";
import { stillPlayingName } from "../../components/director/finish/left-running.ts";
import { rateMarkName } from "@runout/api/rate-event";

/** Plain device storage for event copies (a file per event on the phone, the browser storage on web). */
export interface CopyStore {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
  removeItem(name: string): Promise<void>;
}

/** One line of "Events I run on this phone". No key in it. */
export type DirectorRow = {
  id: string;
  name: string;
  date: string;
  updatedAt: number;
  kind: "lives" | "team";
  /** The event's own status: "setup", "running", "done" (cancelled shows as the event says). */
  status: string;
  /** True while this phone holds a change the server has not accepted. */
  unsent: boolean;
};

/** The secure store entry for an event's director key. Secure store keys allow only letters, digits, ".", "-" and "_". */
export const keyName = (id: string) => `runout_director-key.${id}`;
/** The copy store entry for an event's copy (without the key). */
export const copyName = (id: string) => `runout.director.${id}`;
/** The copy store entry for the list of events on this phone. */
export const INDEX_NAME = "runout.director.index";

/** The server's event id rule (packages/api EventId): 6 to 16 lower-case letters and digits. */
export const isEventId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{6,16}$/.test(id);

/** What an update answers: the copy now held (null: none), and whether this phone could store it. */
export type Updated<T extends Stored> = { saved: Saved<T> | null; stored: boolean };

export type DirectorStore = {
  /** Every event on this phone, most recently changed first. */
  list(): Promise<DirectorRow[]>;
  /** The copy joined with its key, or null when either is missing or broken. */
  load<T extends Stored = Stored>(id: string): Promise<Saved<T> | null>;
  /**
   * Stores the copy and its key. Undo is cut to UNDO_DEPTH; if the copy store refuses it
   * (full), it tries again with no undo steps. Answers false when the copy could not be stored.
   * Throws on an id that isn't an event id (a bug in the caller).
   */
  save<T extends Stored>(saved: Saved<T>): Promise<boolean>;
  /**
   * Reads the copy, runs `change` on it and stores the answer, with no other store call in
   * between (so a save finishing never overwrites a tap). `change` answering the same object,
   * or null, stores nothing. A throw from `change` comes back as the promise's rejection.
   */
  update<T extends Stored>(id: string, change: (now: Saved<T> | null) => Saved<T> | null): Promise<Updated<T>>;
  /** Takes the copy, the key and the list line off this phone. The server's copy is not touched. */
  remove(id: string): Promise<void>;
};

type Copy = Omit<Saved, "key">;

const kindOf = (t: Stored): "lives" | "team" => (t.kind === "team" ? "team" : "lives");

function rowOf(saved: Saved): DirectorRow {
  const t = saved.t;
  return {
    id: t.id,
    name: typeof t.name === "string" ? t.name : "",
    date: typeof t.date === "string" ? t.date : "",
    updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : 0,
    kind: kindOf(t),
    status: typeof t.status === "string" ? t.status : "setup",
    unsent: saved.unsent === true,
  };
}

const isRow = (x: unknown): x is DirectorRow => {
  const r = x as DirectorRow;
  return typeof r === "object" && r !== null && isEventId(r.id) && typeof r.name === "string" && typeof r.updatedAt === "number";
};

/** The copy with its undo steps cut to `depth`, the agreed and unanswered points moved with them. */
function cut(copy: Copy, depth: number): Copy {
  const drop = Math.max(0, copy.undo.length - depth);
  if (drop === 0) return copy;
  const less = (n: number) => Math.max(0, n - drop);
  return {
    ...copy,
    undo: copy.undo.slice(drop),
    ...(copy.synced ? { synced: { ...copy.synced, undo: less(copy.synced.undo) } } : {}),
    ...(copy.unanswered ? { unanswered: { ...copy.unanswered, undo: less(copy.unanswered.undo) } } : {}),
  };
}

export function createDirectorStore(deps: { copies: CopyStore; keys: KeyStore }): DirectorStore {
  const { copies, keys } = deps;
  // One store call at a time: the list is read, changed and written back, and an update
  // reads then writes, so two calls at once could lose one of them.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <R>(work: () => Promise<R>): Promise<R> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  const readList = async (): Promise<DirectorRow[]> => {
    try {
      const parsed: unknown = JSON.parse((await copies.getItem(INDEX_NAME)) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter(isRow) : [];
    } catch {
      // A broken list reads as empty; each event's own copy is still there.
      return [];
    }
  };
  const writeList = async (rows: DirectorRow[]) => {
    rows.sort((a, b) => b.updatedAt - a.updatedAt);
    try {
      await copies.setItem(INDEX_NAME, JSON.stringify(rows));
    } catch {
      // The copy itself is stored; the list line comes back with the next save that fits.
    }
  };

  const loadNow = async <T extends Stored>(id: string): Promise<Saved<T> | null> => {
    if (!isEventId(id)) return null;
    const [text, key] = await Promise.all([copies.getItem(copyName(id)), keys.getItemAsync(keyName(id))]);
    if (!text || !key) return null;
    try {
      const copy = JSON.parse(text) as Copy;
      if (!copy || typeof copy !== "object" || !copy.t || copy.t.id !== id || !Array.isArray(copy.undo)) return null;
      return { ...(copy as Omit<Saved<T>, "key">), key };
    } catch {
      // A copy that can't be read is treated as not on this phone, rather than guessed at.
      return null;
    }
  };

  const saveNow = async <T extends Stored>(saved: Saved<T>): Promise<boolean> => {
    const id = saved.t?.id;
    if (!isEventId(id)) throw new TypeError("A director copy needs an event id of 6 to 16 lower-case letters and digits.");
    const { key, ...rest } = saved;
    if (typeof key !== "string" || key.length === 0) throw new TypeError("A director copy needs its key.");
    const keptKey = await keys.getItemAsync(keyName(id));
    const hadKey = keptKey !== null;
    if (keptKey !== key) await keys.setItemAsync(keyName(id), key);
    const write = async (copy: Copy) => {
      try {
        await copies.setItem(copyName(id), JSON.stringify(copy));
        return true;
      } catch {
        // Refused (most likely full): the caller tries a smaller copy or answers false.
        return false;
      }
    };
    // The undo history is the bulk of what is stored. If the full copy is refused, the event matters more than undo.
    const stored = (await write(cut(rest, UNDO_DEPTH))) || (await write(cut(rest, 0)));
    if (!stored) {
      // A new event that could not be stored leaves no key behind.
      if (!hadKey && (await copies.getItem(copyName(id))) === null) await keys.deleteItemAsync(keyName(id));
      return false;
    }
    const rows = (await readList()).filter((r) => r.id !== id);
    await writeList([...rows, rowOf(saved)]);
    return true;
  };

  return {
    list: () => inTurn(readList),
    load: <T extends Stored = Stored>(id: string) => inTurn(() => loadNow<T>(id)),
    save: <T extends Stored>(saved: Saved<T>) => inTurn(() => saveNow(saved)),
    update: <T extends Stored>(id: string, change: (now: Saved<T> | null) => Saved<T> | null) =>
      inTurn(async (): Promise<Updated<T>> => {
        const now = await loadNow<T>(id);
        const next = change(now);
        if (next === null || next === now) return { saved: now, stored: true };
        return { saved: next, stored: await saveNow(next) };
      }),
    remove: (id: string) =>
      inTurn(async () => {
        if (!isEventId(id)) return;
        await copies.removeItem(copyName(id));
        // The "Still playing" time (DMS5), as the web's removeLocal.
        await copies.removeItem(stillPlayingName(id));
        // The "Already rated" note (Rate these matches); the ratings themselves stay on the server.
        await copies.removeItem(rateMarkName(id));
        await keys.deleteItemAsync(keyName(id));
        await writeList((await readList()).filter((r) => r.id !== id));
      }),
  };
}
