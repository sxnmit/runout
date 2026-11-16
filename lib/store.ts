"use client";

// Local-first storage. The director's device is the source of truth and keeps
// working with no connection. When Supabase is configured, every change is also
// pushed to the cloud so the public live view can follow along.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Tournament } from "./engine";

export type Saved = { t: Tournament; key: string; undo: Tournament[] };
export type IndexEntry = { id: string; name: string; date: string; updatedAt: number };

const INDEX = "runout:index";
const slot = (id: string) => `runout:t:${id}`;
const UNDO_DEPTH = 40;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;

export const cloudEnabled = Boolean(url && anon);

function cloud(): SupabaseClient | null {
  if (!url || !anon) return null;
  if (!client) client = createClient(url, anon, { auth: { persistSession: false } });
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

function write(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // Storage full or blocked: the in-memory state still works for this session.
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

export function loadLocal(id: string): Saved | null {
  return read<Saved>(slot(id));
}

export function saveLocal(saved: Saved): void {
  write(slot(saved.t.id), { ...saved, undo: saved.undo.slice(-UNDO_DEPTH) });
  const { id, name, date, updatedAt } = saved.t;
  const index = (read<IndexEntry[]>(INDEX) ?? []).filter((e) => e.id !== id);
  index.push({ id, name, date, updatedAt });
  write(INDEX, index);
}

export function deleteLocal(id: string): void {
  try {
    localStorage.removeItem(slot(id));
  } catch {}
  write(INDEX, (read<IndexEntry[]>(INDEX) ?? []).filter((e) => e.id !== id));
}

export type PushResult = "ok" | "off" | "error";

export async function pushCloud(t: Tournament, key: string): Promise<PushResult> {
  const c = cloud();
  if (!c) return "off";
  try {
    const { error } = await c.rpc("save_tournament", { p_id: t.id, p_key: key, p_state: t });
    return error ? "error" : "ok";
  } catch {
    return "error";
  }
}

export async function fetchCloud(id: string): Promise<Tournament | null> {
  const c = cloud();
  if (!c) return null;
  try {
    const { data, error } = await c.from("tournaments").select("state").eq("id", id).maybeSingle();
    if (error || !data) return null;
    return data.state as Tournament;
  } catch {
    return null;
  }
}

/** Calls back with the latest state. Realtime when available, polling as a safety net. */
export function watch(id: string, onChange: (t: Tournament | null) => void): () => void {
  let stopped = false;
  let last = -1;
  const emit = (t: Tournament | null) => {
    if (stopped) return;
    if (t && t.updatedAt === last) return;
    last = t?.updatedAt ?? -1;
    onChange(t);
  };
  const pull = async () => {
    const remote = await fetchCloud(id);
    // Same device as the director (or no cloud set up): fall back to local storage.
    const local = loadLocal(id)?.t ?? null;
    if (remote && local) emit(remote.updatedAt >= local.updatedAt ? remote : local);
    else emit(remote ?? local);
  };
  pull();
  const timer = setInterval(pull, 5000);
  const onStorage = (e: StorageEvent) => {
    if (e.key === slot(id)) pull();
  };
  window.addEventListener("storage", onStorage);
  const c = cloud();
  const channel = c
    ?.channel(`t:${id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "tournaments", filter: `id=eq.${id}` }, (payload) => {
      const row = payload.new as { state?: Tournament } | null;
      if (row?.state) emit(row.state);
    })
    .subscribe();
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener("storage", onStorage);
    if (c && channel) c.removeChannel(channel);
  };
}
