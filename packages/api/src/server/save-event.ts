// The save use case: check the copy, then, with the event's row locked, ask
// the rule what to do and write exactly that. No HTTP here (handle.ts maps the
// outcome to a response) and no rule here (packages/domain/src/save.ts).

import { createHash } from "node:crypto";
import type { DirectorKey } from "@runout/domain/access";
import { checkSnapshot, decideSave, refuseBeforeLock } from "@runout/domain/save";
import type { Store } from "@runout/db/server";
import type { ErrorCode, SaveEventBody } from "../contract.ts";
import type { Limit, RateLimited } from "./limits.ts";

/**
 * The limits a save with the right key is counted against (limits.ts): the
 * counters for a save, `creating` when it makes the event, and the rule that
 * judges the counts after.
 */
export type SaveLimits = {
  limits(creating: boolean): Limit[];
  judge(limits: Limit[], counts: number[]): RateLimited | null;
};

/** `bodyHash` is the SHA-256 of the request body as received (hashBody), kept beside the save id. */
export type SaveInput = { id: string; key: DirectorKey; body: SaveEventBody; saveId: string | null; bodyHash: string; limits?: SaveLimits };

export type SaveOutcome =
  | { ok: true; rev: number }
  | { ok: false; code: Extract<ErrorCode, "invalid" | "wrong-key" | "stale" | "save-id-reused">; message: string; field?: string; rev?: number }
  | { ok: false; code: "rate-limited"; message: string; retryAfter: number };

/** SHA-256 of the key, hex, as tournament_keys.key_hash has always stored it. */
export const hashKey = (key: DirectorKey) => createHash("sha256").update(key, "utf8").digest("hex");

/** SHA-256 of a request body, hex: what a replay must match. */
export const hashBody = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export const STALE = "Another device changed this event first. Nothing was changed.";
export const WRONG_KEY = "That is not the director key for this event.";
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
      let outcome: SaveOutcome;
      switch (decision.kind) {
        case "create":
          await write.create({ ...copies, keyHash: presented.keyHash });
          outcome = { ok: true, rev: decision.rev };
          break;
        case "update":
          await write.update({ ...copies, rev: decision.rev });
          outcome = { ok: true, rev: decision.rev };
          break;
        case "replay":
          outcome = { ok: true, rev: decision.rev };
          break;
        case "stale":
          outcome = { ok: false, code: "stale", message: STALE, rev: decision.rev };
          break;
        case "save-id-reused":
          outcome = { ok: false, code: "save-id-reused", message: SAVE_ID_REUSED, rev: decision.rev };
          break;
        case "wrong-key":
          // Counted by the caller (handle.ts), outside this transaction.
          return wrongKey;
      }
      // Every save the key allows is counted, in the save's own transaction
      // and after its write: when a count passes its limit, OverLimit rolls
      // back the write and the counts together. So a refused save is never
      // counted (retries of a refused new event never use up the caller's
      // day), and the loser of two first saves of one id is told "wrong key",
      // as before, because its insert fails before anything is counted.
      if (input.limits) {
        const limits = input.limits.limits(decision.kind === "create");
        const refused = input.limits.judge(limits, await write.count(limits));
        if (refused) throw new OverLimit(refused);
      }
      return outcome;
    }, beforeLock);
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    throw e;
  }
}

/** Thrown inside the save's transaction to roll it back when a count passes its limit. */
class OverLimit extends Error {
  readonly refused: RateLimited;
  constructor(refused: RateLimited) {
    super("over a request limit");
    this.refused = refused;
  }
}
