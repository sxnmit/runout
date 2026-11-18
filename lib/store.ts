"use client";

// Local-first storage. The director's device is the source of truth and keeps
// working with no connection. When Supabase is configured, every change is also
// pushed to the cloud so the public live view can follow along.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Tournament } from "./engine";

/** Anything Runout stores: a lives tournament or a team event. */
export type Stored = { id: string; name: string; date: string; updatedAt: number; kind?: string };
export type Saved<T extends Stored = Tournament> = { t: T; key: string; undo: T[] };
export type IndexEntry = { id: string; name: string; date: string; updatedAt: number; kind?: string };

const INDEX = "runout:index";
const slot = (id: string) => `runout:t:${id}`;
const UNDO_DEPTH = 40;
const REQUEST_TIMEOUT_MS = 8000;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;

export const cloudEnabled = Boolean(url && anon);

function cloud(): SupabaseClient | null {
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

export function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("");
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

export type PushResult = "ok" | "off" | "error";

/**
 * Publishes `state` for anyone with the link. `priv`, when given, is stored
 * beside it and can only be read back with the director key.
 */
export async function pushCloud(state: Stored, key: string, priv?: Stored): Promise<PushResult> {
  const c = cloud();
  if (!c) return "off";
  try {
    const { error } = await c.rpc("save_tournament", {
      p_id: state.id,
      p_key: key,
      p_state: state,
      p_private: priv ?? null,
    });
    return error ? "error" : "ok";
  } catch {
    return "error";
  }
}

export async function fetchCloud<T extends Stored = Tournament>(id: string): Promise<T | null> {
  const c = cloud();
  if (!c) return null;
  try {
    const { data, error } = await c.from("tournaments").select("state").eq("id", id).maybeSingle();
    if (error || !data) return null;
    return data.state as T;
  } catch {
    return null;
  }
}

/** The director's full copy, including private fields. Needs the director key. */
export async function fetchPrivate<T extends Stored>(id: string, key: string): Promise<T | null> {
  const c = cloud();
  if (!c) return null;
  try {
    const { data, error } = await c.rpc("load_private", { p_id: id, p_key: key });
    if (error || !data) return null;
    return data as T;
  } catch {
    return null;
  }
}

/** Calls back with the latest state. Realtime when available, polling as a safety net. */
export function watch<T extends Stored = Tournament>(
  id: string,
  onChange: (t: T | null) => void,
  /** Turns the director's local copy into what the public may see. */
  publicView: (local: Stored) => T = (x) => x as T,
): () => void {
  let stopped = false;
  let last = -1;
  let answered = false;
  // Only ever move forwards, so a slow reply cannot put an older state back on screen.
  const emit = (t: T | null) => {
    if (stopped) return;
    if (t ? t.updatedAt <= last : answered) return;
    answered = true;
    if (t) last = t.updatedAt;
    onChange(t);
  };
  const pull = async () => {
    // A phone in a pocket or a background tab does not need to keep asking.
    if (document.hidden) return;
    // Same device as the director, or no database: local storage has it, show that at once.
    const saved = loadLocal<Stored>(id)?.t ?? null;
    if (saved) emit(publicView(saved));
    const remote = await fetchCloud<T>(id);
    if (remote) emit(remote);
    else if (!saved) emit(null);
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
      const row = payload.new as { state?: T } | null;
      if (row?.state) emit(row.state);
    })
    .subscribe();
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("visibilitychange", pull);
    if (c && channel) c.removeChannel(channel);
  };
}
