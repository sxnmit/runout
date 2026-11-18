"use client";

// Everything a director screen needs to load, change, undo and publish one
// stored event. Shared by lives tournaments and team events.

import { useCallback, useEffect, useRef, useState } from "react";
import { cloudEnabled, fetchCloud, fetchPrivate, loadLocal, pushCloud, saveLocal, type Saved, type Stored } from "./store";

/** "unsaved" means the change is neither on this device nor in the database yet. */
export type Sync = "local" | "saving" | "live" | "offline" | "unsaved";
export type Apply<T> = (fn: (t: T) => T, opts?: { undoable?: boolean }) => boolean;

type Options<T extends Stored> = {
  /** Expected kind. Lives tournaments have no `kind` field, so they are "lives". */
  kind: "lives" | "team";
  /** Route segment for the director link, e.g. "t" or "team". */
  route: string;
  /** What anyone with the public link may see. */
  publish: (t: T) => Stored;
  /** Whether the full copy must be stored privately, separate from the public one. */
  hasPrivateData: boolean;
  /** Brings a copy saved by an older version up to date. Returns the same object if nothing changed. */
  upgrade?: (t: T) => T;
  /**
   * For kinds that used to publish their whole state: turns an old public copy
   * into a director copy, or returns null if the public copy is not enough.
   */
  fromLegacyPublic?: (publicCopy: Stored) => T | null;
};

const RETRY_MS = 15_000;
const kindOf = (t: Stored) => (t.kind === "team" ? "team" : "lives");

export function useSavedEvent<T extends Stored>(id: string, { kind, route, publish, hasPrivateData, upgrade, fromLegacyPublic }: Options<T>) {
  const [saved, setSaved] = useState<Saved<T> | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "wrong-kind">("loading");
  const [sync, setSync] = useState<Sync>(cloudEnabled ? "saving" : "local");
  // False after this device refused to store a change.
  const [storedHere, setStoredHere] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pushes run one at a time and always send the newest state, so a slow
  // request can never overwrite a newer one.
  const latest = useRef<Saved<T> | null>(null);
  const pushing = useRef(false);
  const dirty = useRef(false);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const flush = useCallback(async () => {
    if (!cloudEnabled || pushing.current || !latest.current) return;
    pushing.current = true;
    setSync("saving");
    let ok = true;
    while (dirty.current && ok) {
      dirty.current = false;
      const { t, key } = latest.current;
      ok = (await pushCloud(publish(t), key, hasPrivateData ? t : undefined)) === "ok";
      if (!ok) dirty.current = true;
    }
    pushing.current = false;
    setSync(ok ? "live" : "offline");
  }, [publish, hasPrivateData]);

  const queuePush = useCallback(
    (next: Saved<T>) => {
      latest.current = next;
      dirty.current = true;
      void flush();
    },
    [flush],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Local first: the screen must open at once, with or without a connection.
      let local = loadLocal<T>(id);
      if (local) {
        if (kindOf(local.t) !== kind) return setStatus("wrong-kind");
        const current = upgrade ? upgrade(local.t) : local.t;
        if (current !== local.t) {
          // Undo steps saved in the old shape cannot be replayed.
          local = { ...local, t: current, undo: [] };
          saveLocal(local);
        }
        setSaved(local);
        setStatus("ready");
        queuePush(local);
      }
      const key = local?.key ?? new URLSearchParams(window.location.hash.slice(1)).get("k");
      if (!cloudEnabled || !key) {
        if (!local) setStatus("missing");
        return;
      }
      // Then check whether another director device has moved things on. Newest copy wins.
      let fetched = hasPrivateData ? await fetchPrivate<T>(id, key) : await fetchCloud<T>(id);
      if (!fetched && fromLegacyPublic) {
        const legacy = await fetchCloud<Stored>(id);
        fetched = legacy ? fromLegacyPublic(legacy) : null;
      }
      if (cancelled) return;
      const remote = fetched && upgrade && kindOf(fetched) === kind ? upgrade(fetched) : fetched;
      const current = latest.current;
      if (remote && kindOf(remote) === kind && (!current || remote.updatedAt > current.t.updatedAt)) {
        const next: Saved<T> = { t: remote, key, undo: current ? [...current.undo, current.t] : [] };
        saveLocal(next);
        latest.current = next;
        setSaved(next);
        setStatus("ready");
        if (current) say("Updated from your other device");
      } else if (!current) {
        setStatus(remote ? "wrong-kind" : "missing");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, kind, hasPrivateData, upgrade, fromLegacyPublic, queuePush, say]);

  // Keep trying while offline, and as soon as the connection returns.
  useEffect(() => {
    if (!cloudEnabled) return;
    const retry = () => {
      if (dirty.current) void flush();
    };
    const timer = setInterval(retry, RETRY_MS);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [flush]);

  const commit = useCallback(
    (next: Saved<T>) => {
      setSaved(next);
      const stored = saveLocal(next);
      setStoredHere(stored);
      if (!stored) {
        say("This phone could not save that change. Keep the app open and free up storage.");
      }
      queuePush(next);
    },
    [queuePush, say],
  );

  const apply: Apply<T> = useCallback(
    (fn, opts = {}) => {
      if (!saved) return false;
      try {
        const t = fn(saved.t);
        commit({ ...saved, t, undo: opts.undoable === false ? saved.undo : [...saved.undo, saved.t] });
        return true;
      } catch (e) {
        say(e instanceof Error ? e.message : "Something went wrong");
        return false;
      }
    },
    [saved, commit, say],
  );

  const undo = useCallback(() => {
    if (!saved || saved.undo.length === 0) return;
    const prev = saved.undo[saved.undo.length - 1];
    commit({ ...saved, t: { ...prev, updatedAt: Date.now() }, undo: saved.undo.slice(0, -1) });
    say("Undone");
  }, [saved, commit, say]);

  const share = useCallback(
    async (which: "public" | "director") => {
      if (!saved) return;
      const link =
        which === "public"
          ? `${window.location.origin}/live/${saved.t.id}`
          : `${window.location.origin}/${route}/${saved.t.id}#k=${saved.key}`;
      try {
        if (which === "public" && navigator.share) {
          await navigator.share({ title: saved.t.name, url: link });
          return;
        }
        await navigator.clipboard.writeText(link);
        say(which === "public" ? "Public link copied" : "Director link copied. Keep it private");
      } catch (e) {
        // The share sheet was dismissed: nothing to report.
        if (e instanceof DOMException && e.name === "AbortError") return;
        say(link);
      }
    },
    [saved, route, say],
  );

  // A change that reached the database is safe even if this device could not store it.
  const shownSync: Sync = storedHere || sync === "live" ? sync : "unsaved";
  return { saved, status, sync: shownSync, toast, say, apply, undo, canUndo: (saved?.undo.length ?? 0) > 0, share };
}
