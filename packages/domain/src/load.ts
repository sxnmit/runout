// What a director's device gets back when it loads an event: the director's
// full copy, brought up to date, or nothing usable. The server reads both
// stored copies and the revision in one statement, then asks directorCopy
// which of them a director can work from. Until slice 2 the app made this
// choice itself from load_event's answer (apps/events/lib/use-event.ts,
// fromCloud); the rule is the same, so both paths open the same events while
// both exist.

import { upgrade, type Tournament } from "./engine.ts";
import { checkSnapshot, type DirectorEvent } from "./save.ts";

/** Both copies as stored: `priv` from tournament_keys.private (null if never stored), `pub` from tournaments.state. */
export type StoredCopies = { priv: unknown; pub: unknown };

/** Why a stored event gives no director copy. */
export type Unusable =
  /** Only a public copy is stored, and it cannot become a director copy (a current lives copy has no seed; a team event's has no contacts or payments). */
  | "no-director-copy"
  /** The stored copy is of a kind this version does not know. */
  | "wrong-kind"
  /** The stored copy is not a readable event: not an object, another event's id, an unknown format, or missing parts a saved event needs. */
  | "unreadable";

export type DirectorCopy =
  | { ok: true; event: DirectorEvent; from: "private" | "legacy-public" }
  | { ok: false; reason: Unusable };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Lives tournaments have no `kind` field; team events say "team". Anything else is a kind this version does not know. */
const kindOf = (copy: Record<string, unknown>): "lives" | "team" | null => (!("kind" in copy) || copy.kind === undefined ? "lives" : copy.kind === "team" ? "team" : null);

/** Formats `upgrade` knows how to bring up to date. */
const LIVES_FORMATS = new Set([1, 2, 3]);

/**
 * The director's copy of event `id`, from what is stored.
 *
 * - The private copy, when there is one.
 * - Otherwise, for a lives tournament saved before private copies existed
 *   (format 1 or 2, published whole), its public copy: it holds everything a
 *   director needs and gets a seed from `upgrade`. A current public copy
 *   (format 3) has no seed, and a team event's public copy has no contacts or
 *   payments, so neither can stand in for the director's.
 *
 * A lives copy is brought up to date with `upgrade`. The result must pass the
 * same checks a save does (checkSnapshot), so whatever loads can be saved
 * back through the server.
 */
export function directorCopy(id: string, stored: StoredCopies): DirectorCopy {
  let raw: unknown = stored.priv;
  let from: "private" | "legacy-public" = "private";
  if (raw === null || raw === undefined) {
    if (!isObject(stored.pub)) return { ok: false, reason: "unreadable" };
    const kind = kindOf(stored.pub);
    if (kind === null) return { ok: false, reason: "wrong-kind" };
    if (kind === "team" || stored.pub.v === 3) return { ok: false, reason: "no-director-copy" };
    raw = stored.pub;
    from = "legacy-public";
  }
  if (!isObject(raw)) return { ok: false, reason: "unreadable" };
  const kind = kindOf(raw);
  if (kind === null) return { ok: false, reason: "wrong-kind" };

  let event: unknown = raw;
  if (kind === "lives") {
    if (!LIVES_FORMATS.has(raw.v as number)) return { ok: false, reason: "unreadable" };
    try {
      event = upgrade(raw as unknown as Tournament);
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  const checked = checkSnapshot(id, event);
  return checked.ok ? { ok: true, event: checked.event, from } : { ok: false, reason: "unreadable" };
}
