// PL5: link the sign-ups saved on this phone (lib/signup-codes.ts) to the signed-in account,
// through POST /api/v1/account/players (packages/api/src/account-contract.ts). A sign-up's code
// is the player's secret, so it is sent only from link(), which only a tap on Link calls.
// offer() reads the phone and sends nothing.
//
// The offer is made once per sign-up per account: what the person linked, turned down or the
// server refused is remembered under their user id, so the card never comes back for those.
// A sign-up made later gets its own offer. Turned-down ones stay linkable by hand from
// My sign-ups (`unlinked`).
// Pure: the codes, the secure store and the api are passed in, so Node tests run every step.

import type { LinkPlayerReply } from "@runout/api/account-contract";
import type { Api, ApiCall } from "./api.ts";
import { chunkedStorage, type KeyStore } from "./session-store.ts";
import type { SignupCode, SignupCodes } from "./signup-codes.ts";

/** What the phone remembers for one account, as event ids. */
type Marks = {
  /** Linked (or already linked) to this account. */
  linked: string[];
  /** The person tapped Not now. */
  declined: string[];
  /** The server said no for good: no such sign-up any more, or another account has it. */
  refused: string[];
};

export type LinkDeps = { codes: Pick<SignupCodes, "get" | "list">; store: KeyStore; api: Pick<Api, "post"> };

export type Offer = {
  /** Never offered to this account: the card asks about these. */
  ask: SignupCode[];
  /** Every saved sign-up not linked to this account yet, the turned-down ones included. */
  unlinked: SignupCode[];
  /** Saved sign-ups this account already has. */
  linked: number;
};

export type LinkResult = {
  /** Newly linked, or the server said this account already had it. */
  linked: number;
  /** No longer matches a sign-up (cancelled, or the event removed). */
  gone: number;
  /** Another account already has this player. */
  taken: number;
  /** Still to link because the run stopped. */
  left: number;
  /** Why the run stopped early, in the server's or the app's words. Null when every one was tried. */
  stopped: { code: string; message: string } | null;
};

const empty = (): Marks => ({ linked: [], declined: [], refused: [] });
const keyOf = (userId: string) => `runout:link-signups:${userId}`;

const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

function readRecord(raw: string | null): Marks {
  if (!raw) return empty();
  try {
    const r = JSON.parse(raw) as Partial<Marks>;
    return { linked: ids(r.linked), declined: ids(r.declined), refused: ids(r.refused) };
  } catch {
    // A broken record only means the offer may show again: nothing is sent without a tap.
    return empty();
  }
}

/** How the server's answer to one link counts. */
function outcomeOf(reply: ApiCall<LinkPlayerReply>): "linked" | "gone" | "taken" | "stop" {
  if (reply.ok) return "linked";
  if (reply.code === "refused" && reply.field === "code") return "taken";
  if (reply.code === "not-found" && reply.field === "code") return "gone";
  // Anything else (offline, rate limited, no account yet, not switched on here) says nothing
  // about this sign-up, so it stays to try again.
  return "stop";
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));

/** The words after a run, for the card. */
export function linkSummary(r: LinkResult): string {
  const parts: string[] = [];
  if (r.linked > 0) parts.push(plural(r.linked, "Linked 1 sign-up to your account.", "Linked # sign-ups to your account."));
  if (r.taken > 0)
    parts.push(
      plural(r.taken, "1 is already linked to another account.", "# are already linked to another account.") + " Ask the event's director if that's you.",
    );
  if (r.gone > 0) parts.push(plural(r.gone, "1 no longer matches a sign-up, so it was skipped.", "# no longer match a sign-up, so they were skipped."));
  if (r.stopped) {
    parts.push(r.stopped.message);
    if (r.left > 0) parts.push(plural(r.left, "1 is still to link. Try again later.", "# are still to link. Try again later."));
  }
  return parts.join(" ") || "Nothing to link.";
}

export function createLinkSignups(deps: LinkDeps) {
  const records = chunkedStorage(deps.store);
  const read = async (userId: string) => readRecord(await records.getItem(keyOf(userId)));
  const write = (userId: string, r: Marks) => records.setItem(keyOf(userId), JSON.stringify(r));
  // One run per account at a time: a double tap gets the run already going, never a second send.
  const running = new Map<string, Promise<LinkResult>>();
  // Changes to one account's marks go one after another, so a decline can't drop a link's mark.
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(userId: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(userId) ?? Promise.resolve()).then(work, work);
    queues.set(
      userId,
      run.catch(() => undefined),
    );
    return run;
  };
  const mark = (userId: string, list: keyof Marks, eventId: string) =>
    serial(userId, async () => {
      const r = await read(userId);
      if (!r[list].includes(eventId)) r[list].push(eventId);
      if (list !== "declined") r.declined = r.declined.filter((id) => id !== eventId);
      await write(userId, r);
    });

  return {
    /** What to offer this account. Reads the phone only; sends nothing. */
    async offer(userId: string): Promise<Offer> {
      const [saved, r] = await Promise.all([deps.codes.list(), read(userId)]);
      const done = new Set([...r.linked, ...r.refused]);
      const answered = new Set([...done, ...r.declined]);
      const unlinked = saved.filter((s) => !done.has(s.eventId));
      return { ask: unlinked.filter((s) => !answered.has(s.eventId)), unlinked, linked: saved.length - unlinked.length };
    },

    /** Not now: these are not offered to this account again. Sends nothing. */
    decline(userId: string, eventIds: string[]): Promise<void> {
      return serial(userId, async () => {
        const r = await read(userId);
        for (const id of eventIds) if (!r.declined.includes(id)) r.declined.push(id);
        await write(userId, r);
      });
    },

    /**
     * Link these sign-ups to the signed-in account, one call at a time. Only for a tap on
     * Link. Each code is read again just before it is sent, so one cancelled since the offer
     * is never sent. Stops at the first answer that isn't about the sign-up itself.
     */
    link(userId: string, eventIds: string[]): Promise<LinkResult> {
      const already = running.get(userId);
      if (already) return already;
      const run = (async (): Promise<LinkResult> => {
        const result: LinkResult = { linked: 0, gone: 0, taken: 0, left: 0, stopped: null };
        const todo = [...new Set(eventIds)];
        for (let i = 0; i < todo.length; i++) {
          const saved = await deps.codes.get(todo[i]!);
          if (!saved) continue;
          const reply = await deps.api.post<LinkPlayerReply>("/account/players", { eventId: saved.eventId, code: saved.code }, { auth: "required" });
          const outcome = outcomeOf(reply);
          if (outcome === "stop") {
            result.stopped = { code: reply.ok ? "bad-reply" : reply.code, message: reply.ok ? "" : reply.message };
            result.left = todo.length - i;
            break;
          }
          result[outcome] += 1;
          await mark(userId, outcome === "linked" ? "linked" : "refused", saved.eventId);
        }
        return result;
      })();
      running.set(userId, run);
      return run.finally(() => running.delete(userId));
    },
  };
}

export type LinkSignups = ReturnType<typeof createLinkSignups>;
