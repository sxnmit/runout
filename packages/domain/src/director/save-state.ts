// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, section "packages/domain/src/director".
// The save-state rules every director save follows, on the web and the phone: what a
// stored copy holds, what each server answer means for it, and the words a director reads.
// Pure: no storage, network or clock. The Builder replaces each `notBuilt` body.

/** Anything a director saves: a lives tournament or a team event. Same shape as apps/events/lib/store.ts Stored. */
export type Stored = { id: string; name: string; date: string; updatedAt: number; kind?: string; status?: string };

/** A save that was sent and not answered yet (lost reply, decision 0019). */
export type Unanswered<T extends Stored = Stored> = { t: T; rev: number; saveId: string; undo: number };

/**
 * A director's copy of one event on one device. Same fields as apps/events/lib/store.ts Saved,
 * plus `unanswered`. `key` is the director key: it is held in memory with the copy, and a
 * store must keep it apart from the copy (the phone keeps it in the secure store).
 */
export type Saved<T extends Stored = Stored> = {
  t: T;
  key: string;
  undo: T[];
  /** The server revision this copy is based on. 0 or missing: never saved. */
  rev?: number;
  /** True while this device holds a change the server has not accepted. */
  unsent?: boolean;
  /** While unsent: the last state the server and this device agreed on, and how many undo steps led to it. */
  synced?: { t: T; undo: number };
  /** The unsent change's Idempotency-Key. The same across retries, restarts and reloads. */
  saveId?: string;
  unanswered?: Unanswered<T>;
};

/** One answer of the save route. Same shape as ServerSave in @runout/api/client (this package can't import it). */
export type SaveAnswer =
  | { status: "saved"; rev: number }
  | { status: "stale"; rev: number | null }
  | { status: "deleted" }
  | { status: "use-legacy" }
  | { status: "refused"; code: string; message: string }
  | { status: "error" };

/** Where one event's saving stands on this device. */
export type SaveStatus = "saved" | "saving" | "offline" | "refused" | "stale" | "deleted";
export type SaveState = { status: SaveStatus; message: string | null };

/** What a device does after a save answer. */
export type SaveStep =
  /** Stored as `rev`. */
  | { do: "done"; rev: number }
  /** No clear answer: keep the copy unsent and send again later with the same save id. */
  | { do: "retry" }
  /** Refused for good: stop sending until the next change. `message` is for the director. */
  | { do: "stop"; message: string }
  /** Another device saved first: load the newer copy and adopt it. */
  | { do: "adopt" }
  /** The event was deleted: stop for good. */
  | { do: "gone" };

/** Undo steps kept per event. */
export const UNDO_DEPTH = 40;

export const KEPT = "Your changes are kept on this phone.";
export const CONFLICT = "Another device changed this event first. Your last change was not applied. Check and redo it.";
export const DELETED_NOTE = "This event was deleted, so changes to it can't be saved.";

const notBuilt = (name: string): never => {
  throw new Error(`DMS1: ${name} is not built yet`);
};

/** The chip's word for a status: Saved, Saving, Saved offline or Not saved. */
export function saveStateLabel(status: SaveStatus): string {
  return notBuilt(`saveStateLabel(${status})`);
}

/** The line a director reads when a save is refused for good: the server's words, KEPT, and what to do. */
export function refusalNote(code: string, message: string): string {
  return notBuilt(`refusalNote(${code}, ${message.length})`);
}

/** What to do with a save answer. */
export function stepFor(answer: SaveAnswer): SaveStep {
  return notBuilt(`stepFor(${answer.status})`);
}

/** The copy made by a director's change `next` on top of `held`, with a new save id. */
export function nextChange<T extends Stored>(held: Saved<T>, next: T, saveId: string, opts: { undoable?: boolean } = {}): Saved<T> {
  return notBuilt(`nextChange(${held.t.id}, ${next.id}, ${saveId.length}, ${String(opts.undoable)})`);
}

/** The copy after Undo: the last undo step as a new change with a new save id, or null with nothing to undo. */
export function undoChange<T extends Stored>(held: Saved<T>, saveId: string): Saved<T> | null {
  return notBuilt(`undoChange(${held.t.id}, ${saveId.length})`);
}

/** The copy as it goes out: its save id (given one if it has none) recorded as `unanswered`. */
export function markSending<T extends Stored>(copy: Saved<T>, newSaveId: () => string): Saved<T> {
  return notBuilt(`markSending(${copy.t.id}, ${typeof newSaveId})`);
}

/** True when a stored `unanswered` record is a save this copy still waits on: same event, same base revision, a save id. */
export function fitsUnanswered<T extends Stored>(earlier: Unanswered<T>, copy: Saved<T>): boolean {
  return notBuilt(`fitsUnanswered(${earlier.saveId.length}, ${copy.t.id})`);
}

/** The copy to keep once the server stored `sending` as `rev`. `now` is the copy held now. */
export function afterSaved<T extends Stored>(now: Saved<T>, sending: Saved<T>, rev: number): Saved<T> {
  return notBuilt(`afterSaved(${now.t.id}, ${sending.t.id}, ${rev})`);
}
