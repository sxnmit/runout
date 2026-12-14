// The save use case: check the copy, then, with the event's row locked, ask
// the rule what to do and write exactly that. No HTTP here (handle.ts maps the
// outcome to a response) and no rule here (packages/domain/src/save.ts).

import { createHash } from "node:crypto";
import type { DirectorKey } from "@runout/domain/access";
import { checkSnapshot, decideSave, refuseBeforeLock } from "@runout/domain/save";
import type { Store } from "@runout/db/server";
import type { ErrorCode, SaveEventBody } from "../contract.ts";

/** `bodyHash` is the SHA-256 of the request body as received (hashBody), kept beside the save id. */
export type SaveInput = { id: string; key: DirectorKey; body: SaveEventBody; saveId: string | null; bodyHash: string };

export type SaveOutcome =
  | { ok: true; rev: number }
  | { ok: false; code: Extract<ErrorCode, "invalid" | "wrong-key" | "stale" | "save-id-reused">; message: string; field?: string; rev?: number };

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

  return store.withEventLocked<SaveOutcome>(input.id, async (row, write) => {
    const decision = decideSave(row, presented);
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
      case "wrong-key":
        return wrongKey;
    }
  }, beforeLock);
}
