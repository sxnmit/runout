// The save use case: check the copy, then, with the event's row locked, ask
// the rule what to do and write exactly that. No HTTP here (handle.ts maps the
// outcome to a response) and no rule here (packages/domain/src/save.ts).

import { createHash } from "node:crypto";
import type { DirectorKey } from "@runout/domain/access";
import { checkSnapshot, decideSave, refuseBeforeLock, refuseSameNames } from "@runout/domain/save";
import type { Store } from "@runout/db/server";
import type { ErrorCode, SaveEventBody } from "../contract.ts";
import { OverLimit, type Limit, type RateLimited } from "./limits.ts";

/**
 * The limits a save with the right key is counted against (limits.ts): the
 * counters for a save, `creating` when it makes the event, and the rule that
 * judges the counts, before the save writes anything.
 */
export type SaveLimits = {
  limits(creating: boolean): Limit[];
  judge(limits: Limit[], counts: number[]): RateLimited | null;
};

/** `bodyHash` is the SHA-256 of the request body as received (hashBody), kept beside the save id. */
export type SaveInput = { id: string; key: DirectorKey; body: SaveEventBody; saveId: string | null; bodyHash: string; limits?: SaveLimits };

export type SaveOutcome =
  | { ok: true; rev: number }
  | { ok: false; code: Extract<ErrorCode, "invalid" | "wrong-key" | "stale" | "save-id-reused" | "deleted">; message: string; field?: string; rev?: number }
  | { ok: false; code: "rate-limited"; message: string; retryAfter: number };

/**
 * Whether `e` is the database refusing a change because of the event's
 * lifecycle (0010_event_lifecycle.sql): `message` is the exception's text,
 * raised with Postgres's default code P0001. The triggers there raise
 * "this event was deleted" for a save under a deleted id (a save that waited
 * on the delete included) and "this event was cancelled" for a sign-up that
 * reached a cancelled event.
 */
export function raisedByDatabase(e: unknown, message: string): boolean {
  const err = e as { code?: unknown; message?: unknown } | null;
  return err?.code === "P0001" && err?.message === message;
}

/** SHA-256 of the key, hex, as tournament_keys.key_hash has always stored it. */
export const hashKey = (key: DirectorKey) => createHash("sha256").update(key, "utf8").digest("hex");

/** SHA-256 of a request body, hex: what a replay must match. */
export const hashBody = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export const STALE = "Another device changed this event first. Nothing was changed.";
export const WRONG_KEY = "That is not the director key for this event.";
export const DELETED = "This event was deleted. It no longer exists.";
export const SAVE_ID_REUSED = "This change was already sent once with different contents. Nothing was saved. Your next change will save again.";

export async function saveEvent(store: Store, input: SaveInput): Promise<SaveOutcome> {
  const checked = checkSnapshot(input.id, input.body.event);
  if (!checked.ok) return { ok: false, code: "invalid", message: checked.message, field: checked.field };
  const presented = { keyHash: hashKey(input.key), baseRev: input.body.baseRev, saveId: input.saveId, bodyHash: input.bodyHash };
  const copies = { state: checked.publicCopy, priv: checked.event, saveId: input.saveId, saveHash: input.bodyHash };
  const wrongKey: SaveOutcome = { ok: false, code: "wrong-key", message: WRONG_KEY };

  // A wrong key is answered from an unlocked read, so it never queues behind the director's save.
  const beforeLock = (row: Parameters<typeof refuseBeforeLock>[0]) => (refuseBeforeLock(row, presented) ? wrongKey : undefined);

  try {
    return await store.withEventLocked<SaveOutcome>(input.id, async (row, write) => {
      const decision = decideSave(row, presented);
      // Counted by the caller (handle.ts), outside this transaction.
      if (decision.kind === "wrong-key") return wrongKey;
      // Two players whose names look the same, one of them new since the
      // stored copy: refused before anything is counted or written, unless
      // the stored copy has started (#166).
      if (decision.kind === "create" || decision.kind === "update") {
        const same = refuseSameNames(decision.kind === "create" || !row ? null : { status: row.status, players: row.players }, checked.event);
        if (same) return { ok: false, code: "invalid", message: same.message, field: same.field };
      }
      // Every save the key allows is counted, in the save's own transaction
      // and before its write, so a save over its limit is refused before it
      // writes either copy (it holds the event's row lock only for this one
      // short statement). When a count passes its limit, OverLimit rolls the
      // counts back. So a refused save is never counted (retries of a refused
      // new event never use up the caller's day), and the loser of two first
      // saves of one id is still told "wrong key", as before: its insert fails
      // after its counts, the whole transaction is rolled back, counts
      // included, and the retry sees the winner's row and a wrong key before
      // counting anything.
      if (input.limits) {
        const limits = input.limits.limits(decision.kind === "create");
        const refused = input.limits.judge(limits, await write.count(limits));
        if (refused) throw new OverLimit(refused);
      }
      switch (decision.kind) {
        case "create":
          await write.create({ ...copies, keyHash: presented.keyHash });
          return { ok: true, rev: decision.rev };
        case "update":
          await write.update({ ...copies, rev: decision.rev });
          return { ok: true, rev: decision.rev };
        case "replay":
          return { ok: true, rev: decision.rev };
        case "stale":
          return { ok: false, code: "stale", message: STALE, rev: decision.rev };
        case "save-id-reused":
          return { ok: false, code: "save-id-reused", message: SAVE_ID_REUSED, rev: decision.rev };
      }
    }, beforeLock);
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    // The event row was gone (deleted, or deleted while this save waited for
    // its lock), so the save tried to create it and the tombstone refused.
    if (raisedByDatabase(e, "this event was deleted")) return { ok: false, code: "deleted", message: DELETED };
    throw e;
  }
}
