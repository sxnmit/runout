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

/** "unsaved" means the change is neither on this device nor in the database yet. */
export type Sync = "local" | "saving" | "live" | "offline" | "unsaved";
export type Apply<T> = (fn: (t: T) => T, opts?: { undoable?: boolean }) => boolean;
/** The links a director can send out. "register" is for players signing up. */
export type ShareLink = "public" | "board" | "register" | "director";
/** What a share did: sent through the share sheet, copied, shown in a toast to copy by hand (copying failed), or dismissed. */
export type ShareResult = "shared" | "copied" | "shown" | "cancelled";

type Options<T extends Stored> = {
  /** Expected kind. Lives tournaments have no `kind` field, so they are "lives". */
  kind: "lives" | "team";
  /** Route segment for the director link, e.g. "t" or "team". */
  route: string;
  /** What anyone with the public link may see. The full copy is stored privately beside it. */
  publish: (t: T) => Stored;
  /** Brings a copy saved by an older version up to date. Returns the same object if nothing changed. */
  upgrade?: (t: T) => T;
  /**
   * For kinds that used to publish their whole state: turns an old public copy
   * into a director copy, or returns null if the public copy is not enough.
   */
  fromLegacyPublic?: (publicCopy: Stored) => T | null;
};

const FOLLOW_MS = 5000;
const kindOf = (t: Stored) => (t.kind === "team" ? "team" : "lives");

const CONFLICT = "Another device changed this event first. Your last change was not applied. Check and redo it.";
const FOLLOWED = "Updated from another device";

export function useSavedEvent<T extends Stored>(id: string, { kind, route, publish, upgrade, fromLegacyPublic }: Options<T>) {
  const [saved, setSaved] = useState<Saved<T> | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "wrong-kind">("loading");
  const [sync, setSync] = useState<Sync>(cloudEnabled ? "saving" : "local");
  // False after this device refused to store a change.
  const [storedHere, setStoredHere] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The newest copy, ahead of React's state by up to one render. Every change
  // starts from this, so a revision learned mid-tap is never lost.
  const latest = useRef<Saved<T> | null>(null);
  // Only one conversation with the database at a time.
  const busy = useRef(false);
  // The copy the server last refused, so its message is shown once, not on every retry.
  const refused = useRef<T | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    // Long toasts stay longer, so a sentence or two can be read to the end.
    toastTimer.current = setTimeout(() => setToast(null), Math.max(4500, msg.length * 60));
  }, []);

  /** Makes `next` the current copy, on screen and on this device. */
  const keep = useCallback((next: Saved<T>) => {
    latest.current = next;
    setSaved(next);
    const stored = saveLocal(next);
    setStoredHere(stored);
    return stored;
  }, []);

  /** The director's copy held by the database, brought up to date, or null if it cannot be used. */
  const fromCloud = useCallback(
    (event: CloudEvent): T | null => {
      const raw = (event.priv as T | null) ?? (event.pub && fromLegacyPublic ? fromLegacyPublic(event.pub) : null);
      if (!raw || kindOf(raw) !== kind) return null;
      return upgrade ? upgrade(raw) : raw;
    },
    [kind, upgrade, fromLegacyPublic],
  );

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

  /**
   * A copy stored before revisions existed has no revision to send. Settle it
   * once the old way, by which copy is newer, and from then on by revision.
   * Returns false if the database could not be reached, to try again later.
   */
  const settleLegacyCopy = useCallback(
    async (copy: Saved<T>) => {
      const rev = await fetchRev(id);
      if (rev === "error") return false;
      if (rev === "none" || rev === "unsupported") {
        keep({ ...copy, rev: 0, unsent: true });
        return true;
      }
      const event = await fetchEvent(id, copy.key);
      if (!event) return false;
      const theirs = fromCloud(event);
      if (theirs && theirs.updatedAt > copy.t.updatedAt) keep(adopt({ ...copy, unsent: false }, theirs, event.rev));
      else keep({ ...copy, rev: event.rev, unsent: true });
      return true;
    },
    [id, fromCloud, keep],
  );

  /** Sends this device's unsent changes, and follows the database when there are none. */
  const reconcile = useCallback(async (): Promise<void> => {
    if (!cloudEnabled || busy.current || !latest.current) return;
    busy.current = true;
    let reached = true;
    try {
      if (latest.current.rev === undefined) reached = await settleLegacyCopy(latest.current);

      // Round again if a tap landed while the database was being checked.
      do {
        while (reached && latest.current.unsent) {
          setSync("saving");
          // Copies queued before save ids existed get one now, kept with the copy for every retry.
          if (!latest.current.saveId) keep({ ...latest.current, saveId: newSaveId() });
          const sending = latest.current;
          const result = await pushCloud(publish(sending.t), sending.key, sending.t, sending.rev ?? 0, sending.saveId ?? newSaveId());
          if (result.status === "saved") {
            // A change made while that save was in flight is still unsent, under its own save id.
            const now = latest.current;
            const more = now.t !== sending.t;
            keep({
              ...now,
              rev: result.rev,
              unsent: more,
              synced: more ? { t: sending.t, undo: sending.undo.length } : undefined,
              saveId: more ? now.saveId : undefined,
            });
          } else if (result.status === "stale") {
            reached = await takeCloudCopy(sending.key, CONFLICT);
          } else {
            // Refused: the copy stays here, unsent, and the director is told why once.
            if (result.status === "refused" && refused.current !== sending.t) {
              refused.current = sending.t;
              say(result.message);
            }
            reached = false;
          }
        }

        if (reached) {
          const before = latest.current;
          const rev = await fetchRev(id);
          if (rev === "error") reached = false;
          else if (typeof rev === "number" && rev > (before.rev ?? 0)) {
            reached = await takeCloudCopy(before.key, FOLLOWED, before);
          }
        }
      } while (reached && latest.current.unsent);
    } finally {
      busy.current = false;
    }
    setSync(reached ? "live" : "offline");
  }, [id, publish, keep, say, settleLegacyCopy, takeCloudCopy]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Local first: the screen must open at once, with or without a connection.
      let local = loadLocal<T>(id);
      if (local) {
        if (kindOf(local.t) !== kind) return setStatus("wrong-kind");
        const current = upgrade ? upgrade(local.t) : local.t;
        // Undo steps saved in the old shape cannot be replayed. A copy changed here is a
        // new change, so it gets a new save id: the server refuses an old id with another body.
        if (current !== local.t) local = { ...local, t: current, undo: [], saveId: undefined };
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

  const commit = useCallback(
    (next: Saved<T>) => {
      const base = latest.current;
      // Remember where this device and the database last agreed, in case this change is refused.
      const synced = !base || base.unsent ? base?.synced : { t: base.t, undo: base.undo.length };
      if (!keep({ ...next, unsent: true, synced, saveId: newSaveId() })) {
        say("This phone could not save that change. Keep the app open and free up storage.");
      }
      void reconcile();
    },
    [keep, say, reconcile],
  );

  const apply: Apply<T> = useCallback(
    (fn, opts = {}) => {
      const base = latest.current;
      if (!base) return false;
      try {
        const t = fn(base.t);
        commit({ ...base, t, undo: opts.undoable === false ? base.undo : [...base.undo, base.t] });
        return true;
      } catch (e) {
        say(e instanceof Error ? e.message : "Something went wrong");
        return false;
      }
    },
    [commit, say],
  );

  const undo = useCallback(() => {
    const base = latest.current;
    if (!base || base.undo.length === 0) return;
    const prev = base.undo[base.undo.length - 1];
    commit({ ...base, t: { ...prev, updatedAt: Date.now() }, undo: base.undo.slice(0, -1) });
    say("Undone");
  }, [commit, say]);

  const share = useCallback(
    async (which: ShareLink, { note }: { note?: Promise<string | null> } = {}): Promise<ShareResult> => {
      if (!saved) return "cancelled";
      const live = `${window.location.origin}/live/${saved.t.id}`;
      const link = {
        public: live,
        board: `${live}/board`,
        register: `${window.location.origin}/join/${saved.t.id}`,
        director: `${window.location.origin}/${route}/${saved.t.id}#k=${saved.key}`,
      }[which];
      const copied = {
        public: "Live view link copied",
        board: "Board link copied",
        register: "Sign-up form link copied",
        director: "Director link copied. Keep it private",
      }[which];
      let result: ShareResult;
      try {
        if (which !== "director" && navigator.share) {
          await navigator.share({ title: saved.t.name, url: link });
          result = "shared";
        } else {
          await navigator.clipboard.writeText(link);
          result = "copied";
        }
      } catch (e) {
        // The share sheet was dismissed: nothing to report.
        if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
        // The link itself, so it can be copied by hand. Nothing may replace this toast.
        say(link);
        return "shown";
      }
      // The confirmation shows at once. A note that arrives later joins it in the same toast, so
      // "copied" is never lost and a slow check never leaves the press without an answer.
      if (result === "copied") say(copied);
      const extra = note ? await note : null;
      if (extra) say(result === "copied" ? `${copied}. ${extra}` : extra);
      return result;
    },
    [saved, route, say],
  );

  // A change that reached the database is safe even if this device could not store it.
  const shownSync: Sync = storedHere || sync === "live" ? sync : "unsaved";
  return { saved, status, sync: shownSync, toast, say, apply, undo, canUndo: (saved?.undo.length ?? 0) > 0, share };
}
