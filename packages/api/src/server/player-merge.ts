// Merging duplicate player records through the server (decision 0052): the use
// cases behind /api/v1/admin/players. Admins only: the role table's
// grant-roles action (admin's alone) is asked here before any read, and 0245's
// functions ask again as a bug guard. No HTTP here (account-handle.ts) and no
// SQL (packages/db/src/player-merge-store.ts). Nothing answered holds a phone,
// an email, a Fargo ID or a rating.

import type { AccountStore, PlayerMergeStore } from "@runout/db/server";
import { MERGE_WORDS, clashWords } from "@runout/domain/player-merge";
import type { DuplicatesReply, MergePreviewReply, MergeReply, PlayerSearchReply } from "../account-contract.ts";
import { withAccount, type AccountOutcome } from "./accounts.ts";

const NOT_ADMIN = "Only an admin can do this.";
/** The shortest and longest name search; an id is always taken. */
export const PLAYER_FIND_MIN = 2;
export const PLAYER_FIND_MAX = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ok = <T,>(reply: T): AccountOutcome<T> => ({ ok: true, reply });
const no = (code: "forbidden" | "not-found" | "invalid" | "conflict" | "refused", message: string, field?: string): AccountOutcome<never> => ({
  ok: false,
  code,
  message,
  ...(field ? { field } : {}),
});

/** Runs `fn` for an admin only (the account's roles, then 0245 again). */
function asAdmin<T>(accounts: AccountStore, userId: string, fn: () => Promise<AccountOutcome<T>>): Promise<AccountOutcome<T>> {
  return withAccount(accounts, userId, "grant-roles", fn);
}

/**
 * The player record id in what an admin typed or pasted: a bare id, or any
 * address whose path is /rankings/players/<id> (only the id is sent on). Null otherwise.
 */
export function playerIdFrom(input: string): string | null {
  const text = input.trim();
  if (UUID.test(text)) return text.toLowerCase();
  let path: string;
  try {
    path = new URL(text).pathname;
  } catch {
    return null;
  }
  const m = /^\/rankings\/players\/([^/]+)\/?$/.exec(path);
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : null;
}

export function findDuplicates(accounts: AccountStore, merge: PlayerMergeStore, input: { userId: string }): Promise<AccountOutcome<DuplicatesReply>> {
  return asAdmin(accounts, input.userId, async () => {
    const groups = await merge.duplicates(input.userId);
    if (groups === "not-admin") return no("forbidden", NOT_ADMIN);
    return ok({ groups });
  });
}

export function searchPlayers(accounts: AccountStore, merge: PlayerMergeStore, input: { userId: string; query: string }): Promise<AccountOutcome<PlayerSearchReply>> {
  return asAdmin(accounts, input.userId, async () => {
    const words = input.query.trim().replace(/\s+/g, " ");
    const id = playerIdFrom(words);
    if (!id && (words.length < PLAYER_FIND_MIN || words.length > PLAYER_FIND_MAX)) return no("invalid", MERGE_WORDS.tooShort, "query");
    const players = await merge.search(input.userId, id ?? words);
    if (players === "not-admin") return no("forbidden", NOT_ADMIN);
    return ok({ players });
  });
}

export function previewMerge(
  accounts: AccountStore,
  merge: PlayerMergeStore,
  input: { userId: string; a: string | null; b: string | null },
): Promise<AccountOutcome<MergePreviewReply>> {
  return asAdmin(accounts, input.userId, async () => {
    if (!input.a || !input.b) return no("not-found", MERGE_WORDS.notFound, input.a ? "b" : "a");
    const plan = await merge.preview(input.userId, input.a, input.b);
    if (plan === "not-admin") return no("forbidden", NOT_ADMIN);
    switch (plan.status) {
      case "ok":
        return ok({ keep: plan.keep, drop: plan.drop, moves: plan.moves, clashes: plan.clashes, token: plan.token });
      case "same":
        return no("invalid", MERGE_WORDS.same, "b");
      case "merged-away":
        return no("conflict", MERGE_WORDS.mergedAway);
      case "not-found":
        return no("not-found", MERGE_WORDS.notFound);
    }
  });
}

export function mergePlayers(
  accounts: AccountStore,
  merge: PlayerMergeStore,
  input: { userId: string; a: string; b: string; token: string },
): Promise<AccountOutcome<MergeReply>> {
  return asAdmin<MergeReply>(accounts, input.userId, async () => {
    const r = await merge.merge(input.userId, input.a.toLowerCase(), input.b.toLowerCase(), input.token);
    if (r === "not-admin") return no("forbidden", NOT_ADMIN);
    switch (r.status) {
      case "merged":
        return ok({ keepId: r.keepId, dropId: r.dropId, already: false, moved: r.moved });
      case "already":
        return ok({ keepId: r.keepId, dropId: r.dropId, already: true, moved: null });
      case "changed":
        return no("conflict", MERGE_WORDS.changed, "token");
      case "clash":
        return no("refused", [MERGE_WORDS.clash, ...r.clashes.map(clashWords)].join(" "));
      case "merged-away":
        return no("conflict", MERGE_WORDS.mergedAway);
      case "same":
        return no("invalid", MERGE_WORDS.same, "b");
      case "not-found":
        return no("not-found", MERGE_WORDS.notFound);
    }
  });
}
