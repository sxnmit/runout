// The load use case: a director's copy with the revision it belongs to. No
// HTTP here (handle.ts maps the outcome to a response) and no rule
// here (packages/domain/src/load.ts and access.ts).

import { sameKey, type DirectorKey } from "@runout/domain/access";
import { directorCopy } from "@runout/domain/load";
import type { Store } from "@runout/db/server";
import type { LoadEventReply } from "../contract.ts";
import { hashKey, WRONG_KEY } from "./save-event.ts";

/** `keyHash`: the hash to check when the caller has it already (device-keys.ts); else the key's own. */
export type LoadInput = { id: string; key: DirectorKey; keyHash?: string };

export type LoadOutcome = { ok: true; reply: LoadEventReply } | { ok: false; code: "wrong-key"; message: string };

/**
 * The director's copy of event `id`. The key is checked before either copy is
 * read; an unknown id and a wrong key get the same answer, as load_event
 * gives, so the answer does not say which events exist.
 */
export async function loadEvent(store: Store, input: LoadInput): Promise<LoadOutcome> {
  const presented = input.keyHash ?? hashKey(input.key);
  const stored = await store.loadEvent(input.id, (keyHash) => sameKey(keyHash, presented));
  if (stored === null || stored === "refused") return { ok: false, code: "wrong-key", message: WRONG_KEY };
  const copy = directorCopy(input.id, stored);
  const reply: LoadEventReply = copy.ok
    ? { event: copy.event as unknown as Record<string, unknown>, rev: stored.rev }
    : { event: null, rev: stored.rev, unusable: copy.reason };
  return { ok: true, reply };
}
