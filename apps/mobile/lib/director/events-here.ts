// Adding an event to this phone from a director link, and removing it again (local only).
// Contract: apps/mobile/tests/dms1-contract.md, "lib/director/events-here.ts".

import type { Stored } from "@runout/domain/director/save-state";
import { directorLink } from "../links.ts";
import type { DirectorServer } from "./server.ts";
import type { DirectorStore } from "./store.ts";

export type OpenResult =
  /** Stored on this phone; open it at directorPath(eventId). `already`: it was here before (its copy was kept). */
  | { ok: true; eventId: string; kind: "lives" | "team"; already: boolean }
  /** Nothing was stored. `message` is for the director. */
  | { ok: false; message: string };

export const NOT_A_DIRECTOR_LINK = "That isn't a Runout director link. Copy the whole link the director was given.";
/** The server has no copy a director can run (LoadEventReply event null). */
export const NOTHING_TO_RUN = "This event can't be run from this phone yet. Open the director link in a browser.";
export const REMOVED_NOTE = "Removed from this phone. The event stays online, and its director link still works.";
export const NO_ANSWER = "Couldn't reach Runout to check that link, so nothing was added. Check your connection and try again.";
export const NO_ROOM = "This phone has no room to keep that event. Free up some space and try again.";

/** The in-app path of an event's director screen. Never carries the key. A team event's is /director/team/<id> (DMS7). */
export const directorPath = (eventId: string, kind: "lives" | "team" = "lives") =>
  kind === "team" ? `/director/team/${encodeURIComponent(eventId)}` : `/director/${encodeURIComponent(eventId)}`;

const isEventCopy = (x: Record<string, unknown>, id: string): x is Stored & Record<string, unknown> =>
  x.id === id && typeof x.name === "string" && typeof x.date === "string" && typeof x.updatedAt === "number";

/**
 * Checks the key with the server (load) before keeping anything. A wrong key answers the
 * server's own words and keeps nothing; so does no answer. An event already on this phone with
 * the same key keeps its own copy (it may hold unsent changes).
 */
export async function openDirectorLink(deps: { store: DirectorStore; server: DirectorServer }, text: string): Promise<OpenResult> {
  const link = directorLink(text);
  if (!link) return { ok: false, message: NOT_A_DIRECTOR_LINK };
  return openWithKey(deps, link.eventId, link.key);
}

/**
 * The same step for a key this phone got another way ("Get my events back",
 * lib/device-access.ts): checked with the server before anything is kept.
 */
export async function openWithKey(deps: { store: DirectorStore; server: DirectorServer }, eventId: string, key: string): Promise<OpenResult> {
  const here = await deps.store.load(eventId);
  const kindHere = (t: Stored): "lives" | "team" => (t.kind === "team" ? "team" : "lives");
  if (here && here.key === key) return { ok: true, eventId, kind: kindHere(here.t), already: true };

  const loaded = await deps.server.load({ id: eventId, key });
  if (loaded.status === "refused") return { ok: false, message: loaded.message };
  if (loaded.status !== "loaded") return { ok: false, message: NO_ANSWER };

  if (here) {
    // The server takes this key and not the one kept here: keep this phone's copy, with the key that works.
    const stored = await deps.store.save({ ...here, key });
    return stored ? { ok: true, eventId, kind: kindHere(here.t), already: true } : { ok: false, message: NO_ROOM };
  }
  if (!loaded.event || !isEventCopy(loaded.event, eventId)) return { ok: false, message: NOTHING_TO_RUN };
  const t = loaded.event;
  const stored = await deps.store.save({ t, key, undo: [], rev: loaded.rev, unsent: false });
  if (!stored) return { ok: false, message: NO_ROOM };
  return { ok: true, eventId, kind: kindHere(t), already: false };
}

/** Takes the event off this phone (copy, key, list line) and answers REMOVED_NOTE. Sends nothing. */
export async function removeFromDevice(deps: { store: DirectorStore }, id: string): Promise<string> {
  await deps.store.remove(id);
  return REMOVED_NOTE;
}
