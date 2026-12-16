"use client";

// Everything a director screen needs to load, change, undo and publish one
// stored event. Shared by lives tournaments and team events.
//
// How devices stay in step: the database keeps a revision number per event.
// Each device remembers the revision its copy is based on and sends it with
// every save. A save based on an older revision is refused, so one device
// can never silently overwrite another's work. While a director screen is
// open it also checks the revision every few seconds and pulls in changes
// made elsewhere.

import { useCallback, useEffect, useRef, useState } from "react";
import { adopt } from "./adopt";
import { cloudEnabled, fetchEvent, fetchRev, loadLocal, newSaveId, pushCloud, saveLocal, type CloudEvent, type Saved, type Stored } from "./store";
import { kindOf, type KindOptions } from "./kinds";
import { afterSaved, directorCopy, markOpen, nextChange, refusalNote, sentElsewhere, settleLegacy, upToDate, withEventLock } from "./sync-event";

/**
 * "unsaved" means the change is neither on this device nor in the database yet.
 * "refused" means the server will not take the latest change as it is: it is
 * kept on this device and not sent again until the director changes the event.
 */
export type Sync = "local" | "saving" | "live" | "offline" | "unsaved" | "refused";
export type Apply<T> = (fn: (t: T) => T, opts?: { undoable?: boolean }) => boolean;
/** The links a director can send out. "register" is for players signing up. */
export type ShareLink = "public" | "board" | "register" | "director";

const FOLLOW_MS = 5000;

const CONFLICT = "Another device changed this event first. Your last change was not applied. Check and redo it.";
const FOLLOWED = "Updated from another device";

/** `options` comes from kinds.ts (LIVES or TEAM), the same settings the launch flush uses. */
export function useSavedEvent<T extends Stored>(id: string, options: KindOptions<T>) {
  const { kind, route, publish, upgrade } = options;
  const [saved, setSaved] = useState<Saved<T> | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "wrong-kind">("loading");
  const [sync, setSync] = useState<Sync>(cloudEnabled ? "saving" : "local");
  // What the director reads while the server refuses the latest change: what is wrong and what to do.
  const [notice, setNotice] = useState<string | null>(null);
  // False after this device refused to store a change.
  const [storedHere, setStoredHere] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The newest copy, ahead of React's state by up to one render. Every change
  // starts from this, so a revision learned mid-tap is never lost.
  const latest = useRef<Saved<T> | null>(null);
  // Only one conversation with the database at a time.
  const busy = useRef(false);
  // The copy the server last refused for good, and the line that explains it.
  // That copy is not sent again: the next change is.
  const refused = useRef<{ t: T; note: string } | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);

  /** Makes `next` the current copy, on screen and on this device. */
  const keep = useCallback((next: Saved<T>) => {
    latest.current = next;
    setSaved(next);
    const stored = saveLocal(next);
    setStoredHere(stored);
    return stored;
  }, []);

  const fromCloud = useCallback((event: CloudEvent): T | null => directorCopy(event, options), [options]);

  /** Replaces this device's copy with the database's. Returns false if it could not be fetched. */
  const takeCloudCopy = useCallback(
    async (key: string, message: string | null, onlyIfStill?: Saved<T>) => {
      const event = await fetchEvent(id, key);
      const t = event && fromCloud(event);
      if (!event || !t) return false;
      // The director tapped while this was loading. Their change goes first; the save will sort it out.
      if (onlyIfStill && latest.current !== onlyIfStill) return true;
      const mine = latest.current;
      const next = mine ? adopt(mine, t, event.rev) : { t, key, undo: [], rev: event.rev, unsent: false };
      keep(next);
      const canTakeBack = message === FOLLOWED && mine && next.undo.length > mine.undo.length;
      if (message) say(canTakeBack ? `${message}. Undo takes it back.` : message);
      return true;
    },
    [id, fromCloud, keep, say],
  );

  /** Takes the revision another tab or the launch flush already sent this copy at, instead of sending it again. */
  const takeSentElsewhere = useCallback(() => {
    const mine = latest.current;
    const sent = mine && sentElsewhere(mine, loadLocal<T>(id));
    if (sent) keep(sent);
  }, [id, keep]);

  /** Sends this device's unsent changes, and follows the database when there are none. */
  const reconcile = useCallback(async (): Promise<void> => {
    const start = latest.current;
    if (!cloudEnabled || busy.current || !start) return;
    busy.current = true;
    // The newest copy. Never null again once a copy is held.
    const now = () => latest.current ?? start;
    let end = "live" as "live" | "offline" | "refused";
    try {
      await withEventLock(id, async () => {
        takeSentElsewhere();
        const first = now();
        if (first.rev === undefined) {
          const settled = await settleLegacy(id, first, options);
          if (settled === "error") end = "offline";
          else keep(settled === "none" ? { ...first, rev: 0, unsent: true } : settled);
        }

        // Round again if a tap landed while the database was being checked.
        do {
          while (end === "live" && now().unsent) {
            // A copy the server refused for good is not sent again until the director changes it.
            if (refused.current?.t === now().t) {
              end = "refused";
              break;
            }
            setSync("saving");
            // Copies queued before save ids existed get one now, kept with the copy for every retry.
            const saveId = now().saveId ?? newSaveId();
            if (now().saveId !== saveId) keep({ ...now(), saveId });
            const sending = now();
            const result = await pushCloud(publish(sending.t), sending.key, sending.t, sending.rev ?? 0, saveId);
            if (result.status === "saved") keep(afterSaved(now(), sending, result.rev));
            else if (result.status === "stale") {
              if (!(await takeCloudCopy(sending.key, CONFLICT))) end = "offline";
            } else if (result.status === "refused") {
              refused.current = { t: sending.t, note: refusalNote(result.code, result.message) };
              end = "refused";
            } else end = "offline";
          }

          if (end === "live") {
            const before = now();
            const rev = await fetchRev(id);
            if (rev === "error") end = "offline";
            else if (typeof rev === "number" && rev > (before.rev ?? 0) && !(await takeCloudCopy(before.key, FOLLOWED, before))) end = "offline";
          }
        } while (end === "live" && now().unsent);
      });
    } finally {
      busy.current = false;
    }
    setSync(end);
    setNotice(end === "refused" ? (refused.current?.note ?? null) : null);
  }, [id, options, publish, keep, takeCloudCopy, takeSentElsewhere]);

  // The launch flush (flush.ts) leaves alone an event whose screen is open here: this screen sends it.
  useEffect(() => markOpen(id), [id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Local first: the screen must open at once, with or without a connection.
      let local = loadLocal<T>(id);
      if (local) {
        if (kindOf(local.t) !== kind) return setStatus("wrong-kind");
        local = upToDate(local, upgrade);
        keep(local);
        setStatus("ready");
        return void reconcile();
      }
      // Nothing here yet: this is a second device opening the director link.
      const key = new URLSearchParams(window.location.hash.slice(1)).get("k");
      const found = cloudEnabled && key ? await takeCloudCopy(key, null) : false;
      if (cancelled) return;
      setStatus(found ? "ready" : "missing");
      if (found) setSync("live");
    })();
    return () => {
      cancelled = true;
    };
  }, [id, kind, upgrade, keep, reconcile, takeCloudCopy]);

  // Keep in step while the screen is open, and as soon as the connection or the screen comes back.
  useEffect(() => {
    if (!cloudEnabled) return;
    const tick = () => {
      if (!document.hidden) void reconcile();
    };
    const timer = setInterval(tick, FOLLOW_MS);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reconcile]);

  /**
   * Makes the director's change, built by `make` from the newest copy. Returns
   * false when there is no copy yet. Starts from the revision another tab may
   * have sent this copy at (nextChange), so the change is not refused as stale.
   */
  const commit = useCallback(
    (make: (base: Saved<T>) => Saved<T>) => {
      const held = latest.current;
      if (!held) return false;
      const next = nextChange(held, loadLocal<T>(id), make, newSaveId());
      if (!keep(next)) {
        say("This phone could not save that change. Keep the app open and free up storage.");
      }
      // A new change is sent even if the last one was refused.
      setNotice(null);
      void reconcile();
      return true;
    },
    [id, keep, say, reconcile],
  );

  const apply: Apply<T> = useCallback(
    (fn, opts = {}) => {
      try {
        return commit((base) => ({ ...base, t: fn(base.t), undo: opts.undoable === false ? base.undo : [...base.undo, base.t] }));
      } catch (e) {
        say(e instanceof Error ? e.message : "Something went wrong");
        return false;
      }
    },
    [commit, say],
  );

  const undo = useCallback(() => {
    if (!latest.current || latest.current.undo.length === 0) return;
    commit((base) => ({ ...base, t: { ...base.undo[base.undo.length - 1], updatedAt: Date.now() }, undo: base.undo.slice(0, -1) }));
    say("Undone");
  }, [commit, say]);

  const share = useCallback(
    async (which: ShareLink) => {
      if (!saved) return;
      const live = `${window.location.origin}/live/${saved.t.id}`;
      const link = {
        public: live,
        board: `${live}/board`,
        register: `${window.location.origin}/join/${saved.t.id}`,
        director: `${window.location.origin}/${route}/${saved.t.id}#k=${saved.key}`,
      }[which];
      const copied = {
        public: "Public link copied",
        board: "Board link copied",
        register: "Register link copied",
        director: "Director link copied. Keep it private",
      }[which];
      try {
        if (which !== "director" && navigator.share) {
          await navigator.share({ title: saved.t.name, url: link });
          return;
        }
        await navigator.clipboard.writeText(link);
        say(copied);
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
  return { saved, status, sync: shownSync, notice, toast, say, apply, undo, canUndo: (saved?.undo.length ?? 0) > 0, share };
}
