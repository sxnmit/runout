// DMS6 delete for everyone: the event's live page, board, sign-up link and every sign-up (with
// the names, phones and emails players gave) go for good, then the phone drops its copy and key.
// As the web today (apps/events/lib/store.ts deleteCloud and lib/use-event.ts deleteEverywhere),
// through the database function delete_event(p_id, p_key) (0010_event_lifecycle.sql): there is
// no /api/v1 route for it yet (slice flag F-9, medium, assumed). When one lands, only this file
// changes. Never queued: with no answer nothing is deleted and the director is told to try again.
// The key goes only into delete_event's p_key, never into a log or an address.
// Plain .ts with no React Native or Expo import: the rpc comes in from lib/director/device.ts.
// Contract: apps/mobile/tests/dms6-contract.md, "lib/director/delete.ts".

import { NOT_HERE } from "./event-core.ts";
import type { DirectorStore } from "./store.ts";
import type { DirectorSync } from "./sync.ts";

/** supabase-js's rpc, narrowed to the one call: an error has the database's message and code. */
export type DeleteRpc = (fn: "delete_event", args: { p_id: string; p_key: string }) => Promise<{ error: { message?: string; code?: string } | null }>;

export type DeleteResult = { ok: true; message: string } | { ok: false; message: string };

/** How long to wait for a save already on its way (the web's 40 x 250 ms), so the delete takes it with it. */
export const SAVE_WAIT_MS = 250;
export const SAVE_WAIT_TRIES = 40;

/** The web's words (apps/events/lib/use-event.ts). */
export const DELETE_BUSY = "Still saving your last change. Try the delete again in a moment.";
export const DELETE_UNREACHABLE = "Couldn't reach the server, so nothing was deleted. Check the connection and try again.";
export const DELETE_BUSY_SERVER = "The server was busy with another change to this event, so nothing was deleted. Try again in a minute.";
export const DELETE_REFUSED = "The server couldn't delete the event, so nothing was deleted. Try again, and if it keeps failing, cancel the event instead.";
export const DELETE_WRONG_KEY = "This device is not the director of this event, so nothing was deleted.";
export const DELETE_NOT_SET_UP = "Deleting isn't set up on the database yet. Nothing was deleted.";

/** The web's line after a delete: "<name> was deleted." */
export function deletedLine(name: string): string {
  return `${name} was deleted.`;
}

// As the web's store.ts: PostgREST's "no such function", and the codes of a database that gave up
// on a lock (deadlock, statement timeout, lock timeout), worth one more try straight away.
const NO_SUCH_FUNCTION = "PGRST202";
const GAVE_UP = new Set(["40P01", "57014", "55P03"]);

type Outcome = "deleted" | "wrong-key" | "missing" | "unreachable" | "not-set-up" | "busy" | "refused";

/** The web's deleteCloud: one call read the same way, and one more try when the database was busy. */
async function deleteOnServer(rpc: DeleteRpc | null, id: string, key: string): Promise<Outcome> {
  if (!rpc) return "unreachable";
  const once = async (): Promise<Outcome> => {
    try {
      const { error } = await rpc("delete_event", { p_id: id, p_key: key });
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
  return first === "busy" ? once() : first;
}

const REFUSALS: Record<Exclude<Outcome, "deleted" | "missing">, string> = {
  "wrong-key": DELETE_WRONG_KEY,
  "not-set-up": DELETE_NOT_SET_UP,
  unreachable: DELETE_UNREACHABLE,
  busy: DELETE_BUSY_SERVER,
  refused: DELETE_REFUSED,
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  const { store, sync, rpc, wait = pause } = deps;
  const saved = await store.load(id);
  if (!saved) return { ok: false, message: NOT_HERE };
  // A save on its way must land first, so the delete takes it with it rather than it bringing the event back.
  const saving = () => sync.state(id).status === "saving";
  for (let i = 0; i < SAVE_WAIT_TRIES && saving(); i++) await wait(SAVE_WAIT_MS);
  if (saving()) return { ok: false, message: DELETE_BUSY };
  const outcome = await deleteOnServer(rpc, id, saved.key);
  // "missing": the database never had it, so this phone holds the only copy.
  if (outcome !== "deleted" && outcome !== "missing") return { ok: false, message: REFUSALS[outcome] };
  await store.remove(id);
  return { ok: true, message: deletedLine(saved.t.name) };
}
