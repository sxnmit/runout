// Sends, once per page load, every event this phone holds that the database
// has not accepted yet, not only the one whose director screen is open.
// Before the old save path is turned off for the publishable key, a phone must
// be able to send an event its director changed and never opened again (#198).
//
// Each event goes the way its director screen sends it (sync-event.ts and
// pushCloud): with its revision, so a newer copy in the database is never
// overwritten (it answers "stale" and nothing changes on either side), with
// its save id, so a save whose reply was lost is answered again instead of
// written twice, and with the director key it already holds, never another.

import { optionsFor } from "./kinds.ts";
import { cloudEnabled, listLocal, loadLocal, newSaveId, pushCloud, saveLocal, type Saved, type Stored } from "./store.ts";
import { sendNext } from "./lost-reply.ts";
import { isOpenHere, settleLegacy, upToDate, withEventLock } from "./sync-event.ts";

type Entry = { id: string; updatedAt: number };

/**
 * The events to send, oldest change first: copies that hold a director key and
 * either have a change the database has not accepted or were stored before
 * revisions existed (those are settled first, as the director screen does).
 */
export function pickUnsent(index: Entry[], load: (id: string) => Saved<Stored> | null): string[] {
  const seen = new Set<string>();
  return index
    .filter((e) => !seen.has(e.id) && seen.add(e.id))
    .map((e) => ({ e, copy: load(e.id) }))
    .filter(({ copy }) => copy !== null && typeof copy.key === "string" && copy.key !== "" && (copy.unsent === true || copy.rev === undefined))
    .sort((a, b) => a.e.updatedAt - b.e.updatedAt)
    .map(({ e }) => e.id);
}

/** What the flush needs from the browser. Tests swap in their own. */
export type FlushDeps = {
  list: () => Entry[];
  load: (id: string) => Saved<Stored> | null;
  keep: (copy: Saved<Stored>) => boolean;
  push: typeof pushCloud;
  settle: typeof settleLegacy;
  newSaveId: () => string;
  /** Runs `fn` under the event's save lock, or answers "busy" when another tab holds it. */
  lock: <R>(id: string, fn: () => Promise<R>) => Promise<R | "busy">;
  /** True while the event's director screen is open in this tab: it sends its own changes. */
  isOpen: (id: string) => boolean;
};

export const browserDeps: FlushDeps = {
  list: listLocal,
  load: (id) => loadLocal<Stored>(id),
  keep: saveLocal,
  push: pushCloud,
  settle: settleLegacy,
  newSaveId,
  lock: (id, fn) => withEventLock(id, fn, { ifFree: true }),
  isOpen: isOpenHere,
};

/**
 * - sending: the flush is running; `left` events are only on this phone.
 * - offline: it stopped on a network error or a server error; it runs again on the next load or when the connection is back.
 * - done: it went through every event; `left` could not be sent (another device saved first, or the server refused it).
 */
export type FlushStatus = { state: "idle" | "sending" | "offline" | "done"; left: number };

const IDLE: FlushStatus = { state: "idle", left: 0 };
let status: FlushStatus = IDLE;
const listeners = new Set<() => void>();

export const flushStatus = () => status;
export const idleStatus = () => IDLE;
export function onFlushStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function report(next: FlushStatus) {
  status = next;
  for (const listener of listeners) listener();
}

type Sent = "sent" | "kept" | "offline";

/** Sends one event's unsent change, under its save lock. Reads the copy again first: another tab may have sent it. */
async function sendOne(id: string, deps: FlushDeps): Promise<Sent> {
  const found = deps.load(id);
  if (!found || typeof found.key !== "string" || found.key === "") return "kept";
  const opts = optionsFor(found.t);
  // Brought up to date as the director screen does on opening, so the server takes it.
  let copy = upToDate(found, opts.upgrade);
  if (copy !== found && !deps.keep(copy)) return "kept";

  if (copy.rev === undefined) {
    const settled = await deps.settle(id, copy, opts);
    // The director screen settles it when it opens; one copy that cannot be settled now does not stop the rest.
    if (settled === "error") return "kept";
    if (settled === "none") {
      // Never make a row for a copy that is not marked unsent.
      if (copy.unsent !== true) return "kept";
      copy = { ...copy, rev: 0 };
    } else copy = settled;
    if (!deps.keep(copy)) return "kept";
  }
  if (copy.unsent !== true) return "sent";

  // Sent the way the director screen sends it (lost-reply.ts): the change is recorded as unanswered before
  // it goes, so a save whose reply was lost is sent again, with its own save id, before a change made after it.
  // When that earlier save is what went through, the change made after it goes next, a few rounds at most.
  // Any other change still unsent after a save is left to its director screen, as before.
  const current = () => deps.load(id) ?? copy;
  for (let round = 0; round < 4; round++) {
    const before = current();
    const earlierFirst = before.unanswered !== undefined && before.unanswered.saveId !== before.saveId;
    const result = await sendNext({ current, keep: deps.keep, push: deps.push, publish: opts.publish, newSaveId: deps.newSaveId });
    switch (result.status) {
      case "saved":
        if (!earlierFirst || current().unsent !== true) return "sent";
        continue;
      case "again":
        continue;
      case "offline":
        return "offline";
      case "stale":
      case "refused":
      case "deleted":
        // Left exactly as it is. The director screen settles it when opened, and for an event deleted
        // elsewhere (#131) lets go of this copy then.
        return "kept";
      default: {
        const unmapped: never = result;
        throw new Error(`flush: unmapped send result ${JSON.stringify(unmapped)}`);
      }
    }
  }
  return "kept";
}

const stillUnsent = (ids: string[], deps: FlushDeps) => ids.filter((id) => deps.load(id)?.unsent === true && !deps.isOpen(id)).length;

/**
 * One pass over this phone's events, one at a time, oldest first. Stops at the
 * first network or server error: no retry loop, the next load or `online`
 * event runs it again.
 */
export async function runFlush(deps: FlushDeps): Promise<FlushStatus> {
  const ids = pickUnsent(deps.list(), deps.load).filter((id) => !deps.isOpen(id));
  if (ids.length === 0) {
    report(IDLE);
    return IDLE;
  }
  report({ state: "sending", left: stillUnsent(ids, deps) });
  for (const id of ids) {
    // Its director screen may have opened in this tab since the pass began.
    if (deps.isOpen(id)) continue;
    const outcome = await deps.lock(id, () => sendOne(id, deps));
    if (outcome === "offline") {
      const stopped: FlushStatus = { state: "offline", left: stillUnsent(ids, deps) };
      report(stopped);
      return stopped;
    }
    report({ state: "sending", left: stillUnsent(ids, deps) });
  }
  const done: FlushStatus = { state: "done", left: stillUnsent(ids, deps) };
  report(done);
  return done;
}

let running: Promise<FlushStatus> | null = null;

/** Runs a pass unless one is already running in this tab. */
export function flushUnsent(deps: FlushDeps = browserDeps): Promise<FlushStatus> {
  if (!cloudEnabled) return Promise.resolve(IDLE);
  running ??= runFlush(deps).finally(() => {
    running = null;
  });
  return running;
}

let started = false;

/** Once per page load: a pass now, and another whenever the connection comes back. */
export function startFlush() {
  if (started || !cloudEnabled) return;
  started = true;
  void flushUnsent();
  window.addEventListener("online", () => void flushUnsent());
}
