// DMS6 delete for everyone: the event's live page, board, sign-up link and every sign-up (with
// the names, phones and emails players gave) go for good, then the phone drops its copy and key.
// As the web today (apps/events/lib/store.ts deleteCloud and lib/use-event.ts deleteEverywhere),
// through the database function delete_event(p_id, p_key) (0010_event_lifecycle.sql): there is
// no /api/v1 route for it yet (slice flag F-9, medium, assumed). When one lands, only this file
// changes. Never queued: with no answer nothing is deleted and the director is told to try again.
// The key goes only into delete_event's p_key, never into a log or an address.
// Plain .ts with no React Native or Expo import: the rpc comes in from lib/director/device.ts.
// Contract: apps/mobile/tests/dms6-contract.md, "lib/director/delete.ts".
// DMS6 test-first stub: the Builder fills these in.

import type { DirectorStore } from "./store.ts";
import type { DirectorSync } from "./sync.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS6: ${name} is not built yet`);
};

/** supabase-js's rpc, narrowed to the one call: an error has the database's message and code. */
export type DeleteRpc = (fn: "delete_event", args: { p_id: string; p_key: string }) => Promise<{ error: { message?: string; code?: string } | null }>;

export type DeleteResult = { ok: true; message: string } | { ok: false; message: string };

/** How long to wait for a save already on its way (the web's 40 x 250 ms), so the delete takes it with it. */
export const SAVE_WAIT_MS = 0;
export const SAVE_WAIT_TRIES = 0;

/** The web's words (apps/events/lib/use-event.ts). The Builder copies them. */
export const DELETE_BUSY = "";
export const DELETE_UNREACHABLE = "";
export const DELETE_BUSY_SERVER = "";
export const DELETE_REFUSED = "";
export const DELETE_WRONG_KEY = "";
export const DELETE_NOT_SET_UP = "";

/** The web's line after a delete: "<name> was deleted." */
export function deletedLine(name: string): string {
  void name;
  return notBuilt("deletedLine");
}

/**
 * Deletes the event everywhere: the database first, then this phone (store.remove). Waits for a
 * save on its way (sync state "saving") up to SAVE_WAIT_TRIES x SAVE_WAIT_MS, else DELETE_BUSY.
 * The database's answers, as the web's deleteCloud reads them: none = deleted; "wrong key";
 * "no such event" = only this phone had it, so it is removed here; no code or a throw =
 * unreachable; PGRST202 = not set up; 40P01, 57014, 55P03 = busy, tried once more. `rpc` null:
 * this build has no database address, so unreachable. `wait` is for tests (default setTimeout).
 */
export async function deleteEverywhere(
  deps: { store: DirectorStore; sync: Pick<DirectorSync, "state">; rpc: DeleteRpc | null; wait?: (ms: number) => Promise<void> },
  id: string,
): Promise<DeleteResult> {
  void deps;
  void id;
  return notBuilt("deleteEverywhere");
}
