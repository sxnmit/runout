// The hook every director tab uses: the copy, its save state, apply, undo. Wraps
// createEventController (event-core.ts) on the phone's store and sync, polls sync.check every
// REV_POLL_MS (sync.ts) while the screen is open and the app is in the foreground, and calls
// sync.flushAll when the app comes back to the foreground.
// Contract: apps/mobile/tests/dms1-contract.md, "lib/director/use-director-event.ts".

import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import type { SaveState, Saved, Stored } from "@runout/domain/director/save-state";
import { newSaveId } from "../random.ts";
import { director } from "./device.ts";
import { createEventController, type ApplyResult, type EventController } from "./event-core.ts";
import { REV_POLL_MS } from "./sync.ts";
import { linkSoon } from "../device-access-app.ts";

export type DirectorEvent<T extends Stored> = {
  saved: Saved<T> | null;
  /** "loading" until the copy is read; "missing" when it isn't on this phone. */
  status: "loading" | "ready" | "missing";
  save: SaveState;
  apply: (fn: (t: T) => T, opts?: { undoable?: boolean }) => Promise<ApplyResult>;
  undo: () => Promise<boolean>;
  canUndo: boolean;
};

export function useDirectorEvent<T extends Stored>(id: string): DirectorEvent<T> {
  const { store, sync } = director();
  const [saved, setSaved] = useState<Saved<T> | null>(null);
  const [status, setStatus] = useState<DirectorEvent<T>["status"]>("loading");
  const [save, setSave] = useState<SaveState>(() => sync.state(id));
  const event: EventController<T> = useMemo(() => createEventController({ id, store, sync, newSaveId, onChange: (copy: Saved<T> | null) => setSaved(copy) }), [id, store, sync]);

  useEffect(() => {
    // A screen opens one event; another event opens on a screen of its own, so state starts fresh.
    let open = true;
    const stop = sync.subscribe((changed, next) => {
      if (changed !== id || !open) return;
      setSave(next);
      // A save or a poll may have changed the copy (a new revision, another device's change).
      void event.reread();
    });
    void event.open().then((copy) => {
      if (!open) return;
      setStatus(copy ? "ready" : "missing");
      setSave(sync.state(id));
      // Catch up with other devices at once, not only at the first poll.
      if (copy) void event.refresh();
    });
    return () => {
      open = false;
      stop();
    };
  }, [id, event, sync]);

  // Follow other devices while the screen is open and the app is in the foreground.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => void event.refresh(), REV_POLL_MS);
    };
    const stopTimer = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === "active") start();
    const watching = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        // Back in the foreground: send what waited, then catch up with the server.
        void sync.flushAll().then(() => event.refresh());
        start();
      } else stopTimer();
    });
    return () => {
      stopTimer();
      watching.remove();
    };
  }, [event, sync]);

  // Once the server has the event (a revision), link it to the signed-in account if this phone
  // made it (lib/device-access.ts autoLink: once, quietly, never one opened from a link).
  const onServer = (saved?.rev ?? 0) > 0;
  useEffect(() => {
    if (onServer) linkSoon(id);
  }, [id, onServer]);

  const apply = useCallback((fn: (t: T) => T, opts?: { undoable?: boolean }) => event.apply(fn, opts), [event]);
  const undo = useCallback(() => event.undo(), [event]);
  return { saved, status, save, apply, undo, canUndo: (saved?.undo.length ?? 0) > 0 };
}
