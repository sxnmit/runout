"use client";

// Local-first storage. The director's device is the source of truth and keeps
// working with no connection. When Supabase is configured, every change is also
// pushed to the cloud so the public live view can follow along.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadEventFromServer, revFromServer, saveEventOnServer } from "@runout/api/client";
import type { Tournament } from "@runout/domain/engine";
import { isNewer } from "@runout/domain/sync";
export { newKey } from "@runout/domain/random";

/** Anything Runout stores: a lives tournament or a team event. */
export type Stored = { id: string; name: string; date: string; updatedAt: number; kind?: string };
export type Saved<T extends Stored = Tournament> = {
  t: T;
  key: string;
  undo: T[];
  /**
   * The database revision this copy is based on. 0 means the event has never
   * been saved there. Missing on copies stored before revisions existed.
   */
  rev?: number;
  /** True while this device holds changes the database has not accepted. */
  unsent?: boolean;
  /**
   * Kept only while there are unsent changes: the last state the database
   * accepted from or gave to this device, and how many undo steps led to it.
   */
  synced?: { t: T; undo: number };
  /**
   * The id of the unsent change, sent as the save's Idempotency-Key. It stays
   * the same across retries, reloads and restarts, so a save whose reply was
   * lost is answered again instead of being called a conflict.
   */
  saveId?: string;
  /**
   * The last change this device sent with no answer back yet: the copy it
   * carried, the revision it was based on, its save id and how many undo
   * steps led to it. It may have been saved even though no reply came. Kept
   * until a save gets an answer (lost-reply.ts).
   */
  unanswered?: { t: T; rev: number; saveId: string; undo: number };
};
export type IndexEntry = { id: string; name: string; date: string; updatedAt: number; kind?: string };

const INDEX = "runout:index";
const slot = (id: string) => `runout:t:${id}`;
const UNDO_DEPTH = 40;
const REQUEST_TIMEOUT_MS = 8000;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;

export const cloudEnabled = Boolean(url && anon);

export function cloud(): SupabaseClient | null {
  if (!url || !anon) return null;
  if (!client) {
    client = createClient(url, anon, {
      auth: { persistSession: false },
      // Venue wifi stalls more often than it fails. Give up on a request instead of hanging.
      global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) }) },
    });
  }
  return client;
}

function read<T>(k: string): T | null {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Returns false when the browser refused to store the value (storage full or blocked). */
function write(k: string, v: unknown): boolean {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

export function listLocal(): IndexEntry[] {
  return (read<IndexEntry[]>(INDEX) ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadLocal<T extends Stored = Tournament>(id: string): Saved<T> | null {
  return read<Saved<T>>(slot(id));
}

/**
 * Stores the event on this device. Returns false if it could not be stored, so
 * the caller can warn the director: until then the change lives only in memory.
 */
export function saveLocal<T extends Stored>(saved: Saved<T>): boolean {
  // The undo history is the bulk of what is stored. If the full save is
  // refused, the event itself matters more than the ability to undo.
  const stored =
    write(slot(saved.t.id), { ...saved, undo: saved.undo.slice(-UNDO_DEPTH) }) ||
    write(slot(saved.t.id), { ...saved, undo: [] });
  const { id, name, date, updatedAt, kind } = saved.t;
  const index = (read<IndexEntry[]>(INDEX) ?? []).filter((e) => e.id !== id);
  index.push({ id, name, date, updatedAt, kind });
  write(INDEX, index);
  return stored;
}

<<<<<<< HEAD
/**
 * Takes the event off this device: its copy and its line in the list. The
 * database copy, if there is one, is not touched.
 */
/** Where the director's "Still playing" time for an event is kept on this phone (director.tsx). */
export const stillPlayingKey = (id: string) => `runout:still-playing:${id}`;

export function removeLocal(id: string): void {
  try {
    localStorage.removeItem(slot(id));
    localStorage.removeItem(stillPlayingKey(id));
  } catch {
    // Storage is blocked: there was nothing stored to remove.
  }
  write(INDEX, (read<IndexEntry[]>(INDEX) ?? []).filter((e) => e.id !== id));
}

// What the database says to a save, or a sign-up, for an event that was deleted (0010_event_lifecycle.sql).
const WAS_DELETED = "this event was deleted";

type PushOutcome =
=======
export type PushOutcome =
>>>>>>> 98347882f85b89ba9158e87b58c3785b3590b404
  | { status: "saved"; rev: number }
  | { status: "stale" }
  /** The event was deleted: nothing is sent or followed after this. */
  | { status: "deleted" }
  /**
   * The server will not take this copy as it is, and sending it again cannot
   * change that. It stays on the device, unsent; `code` says why and `message`
   * is the server's words for the director.
   */
  | { status: "refused"; code: string; message: string }
  | { status: "error" }
  | { status: "off" };

// PostgREST's code for "no function with these arguments": the database
// script has not been re-run since revisions were added.
const NO_SUCH_FUNCTION = "PGRST202";
// Postgres's code for "no such column".
const NO_SUCH_COLUMN = "42703";

/** A new id for one unsent change. */
export const newSaveId = () => crypto.randomUUID();

// After the server says its routes are not available here (it has no
// database set up), save, load and sign up the old way for a while instead of
// asking it again on every change and every follow tick. The sign-up page
// (signup-api.ts) shares this pause.
const LEGACY_PAUSE_MS = 10 * 60 * 1000;
let legacyUntil = 0;
export const serverOn = () => Date.now() >= legacyUntil;
export const pauseServer = () => {
  legacyUntil = Date.now() + LEGACY_PAUSE_MS;
};

/**
 * Saves the director's copy `priv` and publishes `state` for anyone with the
 * link. `baseRev` is the revision this copy was based on: if the database has
 * moved past it, the save is refused as "stale" and nothing is overwritten.
 *
 * It goes through the server's route (PUT /api/v1/events/:id), which builds
 * the public copy itself. Only when the server answers that the route is not
 * available here does it call save_tournament directly, as before; never on a
 * timeout or an unclear failure, because that save may have gone through.
 */
export async function pushCloud(state: Stored, key: string, priv: Stored | undefined, baseRev: number, saveId: string): Promise<PushOutcome> {
  const c = cloud();
  if (!c) return { status: "off" };
  if (priv && serverOn()) {
    const result = await saveEventOnServer({ id: priv.id, key, event: priv, baseRev, saveId }, { timeoutMs: REQUEST_TIMEOUT_MS });
    if (result.status === "saved") return { status: "saved", rev: result.rev };
    if (result.status === "stale") return { status: "stale" };
    if (result.status === "deleted") return { status: "deleted" };
    if (result.status === "refused") return { status: "refused", code: result.code, message: result.message };
    if (result.status === "error") return { status: "error" };
    pauseServer();
  }
  const args = { p_id: state.id, p_key: key, p_state: state, p_private: priv ?? null };
  try {
    let { data, error } = await c.rpc("save_tournament", { ...args, p_base_rev: baseRev });
    if (error?.code === NO_SUCH_FUNCTION) ({ data, error } = await c.rpc("save_tournament", args));
    if (error?.message === WAS_DELETED) return { status: "deleted" };
    if (error) return { status: "error" };
    const result = data as { status?: string; rev?: number } | null;
    if (result?.status === "stale") return { status: "stale" };
    // A database from before revisions answers with nothing. Treat that as saved at revision 0.
    return { status: "saved", rev: result?.rev ?? 0 };
  } catch {
    return { status: "error" };
  }
}

/** The public copy, "missing" when the database has no such event, "error" when it could not be asked. */
async function fetchCloud<T extends Stored = Tournament>(id: string): Promise<T | "missing" | "error"> {
  const c = cloud();
  if (!c) return "error";
  try {
    const { data, error } = await c.from("tournaments").select("state").eq("id", id).maybeSingle();
    if (error) return "error";
    return data ? (data.state as T) : "missing";
  } catch {
    return "error";
  }
}

/**
 * Whether the event was deleted. Null when the database could not say: out of
 * reach, or 0010_event_lifecycle.sql has not been run on it.
 */
export async function isDeleted(id: string): Promise<boolean | null> {
  const c = cloud();
  if (!c) return null;
  try {
    const { data, error } = await c.rpc("event_deleted", { p_id: id });
    return error ? null : data === true;
  } catch {
    return null;
  }
}

// Postgres gave up rather than wait: two changes waited on each other
// (deadlock), or the delete ran past the time limit. Nothing was deleted, and
// the same delete usually goes through a moment later.
const GAVE_UP = new Set(["40P01", "57014", "55P03"]);

/** How a delete ended. "missing": the database never had the event, so only this device does. */
export type DeleteOutcome = "deleted" | "missing" | "wrong-key" | "not-set-up" | "unreachable" | "busy" | "refused";

/** Deletes the event from the database for good, with everything hanging off it. */
export async function deleteCloud(id: string, key: string): Promise<DeleteOutcome> {
  const c = cloud();
  if (!c) return "unreachable";
  const once = async (): Promise<DeleteOutcome> => {
    try {
      const { error } = await c.rpc("delete_event", { p_id: id, p_key: key });
      if (!error) return "deleted";
      if (error.message === "wrong key") return "wrong-key";
      if (error.message === "no such event") return "missing";
      // supabase-js reports a request that never got an answer as an error with no code.
      if (!error.code) return "unreachable";
      if (error.code === NO_SUCH_FUNCTION) return "not-set-up";
      return GAVE_UP.has(error.code) ? "busy" : "refused";
    } catch {
      return "unreachable";
    }
  };
  const first = await once();
  // Worth one more try straight away: the other change has finished by now.
  return first === "busy" ? once() : first;
}

/**
 * The revision the database holds for an event. "none" if it has never been
 * saved there, "unsupported" if the database predates revisions, "error" if
 * it could not be reached.
 *
 * Asked of the server (GET /api/v1/events/:id/rev, no key, up to 2 seconds
 * old from Vercel's edge). A read changes nothing, so when the server says
 * its route is off here or gives no clear answer, the database is asked
 * directly as before.
 */
export async function fetchRev(id: string): Promise<number | "none" | "unsupported" | "error"> {
  const c = cloud();
  if (!c) return "error";
  if (serverOn()) {
    const result = await revFromServer(id, { timeoutMs: REQUEST_TIMEOUT_MS });
    if (result.status === "rev") return result.rev ?? "none";
    if (result.status === "use-legacy") pauseServer();
  }
  try {
    const { data, error } = await c.from("tournaments").select("rev").eq("id", id).maybeSingle();
    if (error) return error.code === NO_SUCH_COLUMN ? "unsupported" : "error";
    return data ? (data.rev as number) : "none";
  } catch {
    return "error";
  }
}

/** A director's view of what the database holds: the private copy, the public copy, and their revision. */
export type CloudEvent = { priv: Stored | null; pub: Stored | null; rev: number };

/**
 * Needs the director key. Null if the key is wrong, the event is not there, or the database cannot be reached.
 *
 * Asked of the server (GET /api/v1/events/:id), which brings an old copy up
 * to date itself and answers `priv` null when it holds no copy a director can
 * work from; it never sends the public copy. A wrong key or an unknown event
 * is final. When the server says its route is off here or gives no clear
 * answer, load_event is asked directly as before: a load changes nothing, so
 * trying the other path cannot do anything twice.
 */
export async function fetchEvent(id: string, key: string): Promise<CloudEvent | null> {
  const c = cloud();
  if (!c) return null;
  if (serverOn()) {
    const result = await loadEventFromServer({ id, key }, { timeoutMs: REQUEST_TIMEOUT_MS });
    if (result.status === "loaded") return { priv: result.event as Stored | null, pub: null, rev: result.rev };
    if (result.status === "refused") return null;
    if (result.status === "use-legacy") pauseServer();
  }
  try {
    const { data, error } = await c.rpc("load_event", { p_id: id, p_key: key });
    if (error?.code === NO_SUCH_FUNCTION) {
      const legacy = await c.rpc("load_private", { p_id: id, p_key: key });
      if (legacy.error) return null;
      const pub = await fetchCloud<Stored>(id);
      return { priv: legacy.data as Stored | null, pub: typeof pub === "object" ? pub : null, rev: 0 };
    }
    if (error || !data) return null;
    const { private: priv, state, rev } = data as { private: Stored | null; state: Stored | null; rev: number };
    return { priv, pub: state, rev };
  } catch {
    return null;
  }
}

/**
 * Calls back with the latest state. Realtime when available, polling as a
 * safety net. `deleted` is true once the database says the event was deleted;
 * nothing follows that call.
 */
export function watch<T extends Stored = Tournament>(
  id: string,
  onChange: (t: T | null, deleted?: boolean) => void,
  /** Turns the director's local copy into what the public may see. */
  publicView: (local: Stored) => T = (x) => x as T,
): () => void {
  let stopped = false;
  let seen: T | null = null;
  let answered = false;
  const emit = (t: T | null) => {
    if (stopped) return;
    if (t ? !isNewer(t, seen) : answered) return;
    answered = true;
    if (t) seen = t;
    onChange(t);
  };
  const pull = async () => {
    // A phone in a pocket or a background tab does not need to keep asking.
    if (document.hidden || stopped) return;
    // Same device as the director, or no database: local storage has it, show that at once.
    const saved = loadLocal<Stored>(id)?.t ?? null;
    if (saved) emit(publicView(saved));
    const remote = await fetchCloud<T>(id);
    if (typeof remote === "object") return emit(remote);
    if (saved) return;
    // Gone from the database: deleted, or not published yet.
    if (remote === "missing" && (await isDeleted(id)) && !stopped) {
      stop();
      onChange(null, true);
      return;
    }
    emit(null);
  };
  pull();
  const timer = setInterval(pull, 5000);
  const onStorage = (e: StorageEvent) => {
    if (e.key === slot(id)) pull();
  };
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", pull);
  const c = cloud();
  const channel = c
    ?.channel(`t:${id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "tournaments", filter: `id=eq.${id}` }, (payload) => {
      if (payload.eventType === "DELETE") return void pull();
      const row = payload.new as { state?: T } | null;
      if (row?.state) emit(row.state);
    })
    .subscribe();
  function stop() {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("visibilitychange", pull);
    if (c && channel) c.removeChannel(channel);
  }
  return stop;
}
