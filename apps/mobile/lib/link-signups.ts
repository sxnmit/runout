// PL5: link the sign-ups saved on this phone (lib/signup-codes.ts) to the signed-in account,
// through POST /api/v1/account/players (packages/api/src/account-contract.ts). A sign-up's code
// is the player's secret, so it is sent only from link(), which only a tap on Link calls.
// offer() reads the phone and sends nothing.
//
// The offer is made once per sign-up per account: what the person linked, turned down or the
// server refused is remembered under their user id, so the card never comes back for those.
// A sign-up made later gets its own offer. Turned-down ones stay linkable by hand from
// My sign-ups (`unlinked`).
//
// A phone can be shared, and the codes aren't tied to who made them, so two more guards:
// - The phone remembers which account claimed each sign-up (linked it, or tapped Not now on
//   it). A sign-up claimed by one account is never offered to, or sent for, another.
// - The card names each sign-up (player and event) with its own tick, so nothing is linked
//   from a bare count.
// The account is pinned at the tap: before each code is sent the live session is read again,
// and the run stops if it is signed out or is a different account. The code goes with that
// same session's token, so the check and the send can't see two accounts.
// Pure: the codes, the secure store, the session and the api are passed in, so Node tests run every step.

import type { LinkPlayerReply } from "@runout/api/account-contract";
import type { Api, ApiCall } from "./api.ts";
import { chunkedStorage, type KeyStore } from "./session-store.ts";
import type { SignupCodes } from "./signup-codes.ts";

/** What the phone remembers for one account, as event ids. */
type Marks = {
  /** Linked (or already linked) to this account. */
  linked: string[];
  /** The person tapped Not now. */
  declined: string[];
  /** The server said no for good: no such sign-up any more, or another account has it. */
  refused: string[];
  /** Player id -> event id, for each sign-up linked from this phone, so an unlink here can find it. */
  players: Record<string, string>;
};

/** The signed-in session right now: its account and access token. Null when signed out. */
export type LiveSession = { userId: string; token: string };

export type LinkDeps = {
  codes: Pick<SignupCodes, "get" | "list">;
  store: KeyStore;
  api: Pick<Api, "post">;
  /** Read again before every send (lib/use-link-signups.ts reads supabase-js's session). */
  session: () => Promise<LiveSession | null>;
  /** The event's name and date for the card, from what the phone knows or the public copy. */
  event?: (eventId: string) => Promise<{ name: string; date: string | null } | null>;
};

/** One saved sign-up as the card shows it. The private code is left out on purpose. */
export type OfferItem = {
  eventId: string;
  /** The player name it was made under. */
  name: string;
  /** When it was saved on this phone. */
  at: string;
  /** Null when neither the phone nor the public copy knows it. */
  eventName: string | null;
  eventDate: string | null;
  /** This account turned it down before (Not now): the by-hand list leaves it unticked unless true. */
  mine: boolean;
};

export type Offer = {
  /** Never offered to this account, and not claimed by another: the card asks about these. */
  ask: OfferItem[];
  /** Every saved sign-up not linked to this account yet and not claimed by another, the turned-down ones included. */
  unlinked: OfferItem[];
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

const empty = (): Marks => ({ linked: [], declined: [], refused: [], players: {} });
const keyOf = (userId: string) => `runout:link-signups:${userId}`;
/** Phone-wide: event id -> the account that claimed that sign-up on this phone. */
const OWNERS = "runout:link-signups-owners";

function readOwners(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const x = JSON.parse(raw) as unknown;
    if (typeof x !== "object" || x === null || Array.isArray(x)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(x)) if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    // A broken record loses the claims: the card then names each sign-up, and nothing goes without a tap.
    return {};
  }
}

export const STOPPED = {
  signedOut: { code: "not-signed-in", message: "You signed out, so linking stopped." },
  switched: { code: "account-changed", message: "You switched accounts, so linking stopped. Nothing more was sent." },
} as const;

// One queue and one run guard per store (the phone), so two screens' flows can't write over
// each other's marks or send the same codes twice.
const queues = new WeakMap<KeyStore, Promise<unknown>>();
const runs = new WeakMap<KeyStore, Map<string, Promise<LinkResult>>>();

const idMap = (x: unknown): Record<string, string> => {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x)) if (typeof v === "string") out[k] = v;
  return out;
};
const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

function readRecord(raw: string | null): Marks {
  if (!raw) return empty();
  try {
    const r = JSON.parse(raw) as Partial<Marks>;
    return { linked: ids(r.linked), declined: ids(r.declined), refused: ids(r.refused), players: idMap(r.players) };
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
  const owners = async () => readOwners(await records.getItem(OWNERS));
  // One run per account at a time: a double tap gets the run already going, never a second send.
  const running = runs.get(deps.store) ?? new Map<string, Promise<LinkResult>>();
  runs.set(deps.store, running);
  // Changes to the marks go one after another, so a decline can't drop a link's mark.
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(deps.store) ?? Promise.resolve()).then(work, work);
    queues.set(
      deps.store,
      run.catch(() => undefined),
    );
    return run;
  };
  /** Claims these sign-ups for this account on this phone. The first claim stays. */
  const claim = async (userId: string, eventIds: string[]) => {
    const o = await owners();
    let changed = false;
    for (const id of eventIds)
      if (!o[id]) {
        o[id] = userId;
        changed = true;
      }
    if (changed) await records.setItem(OWNERS, JSON.stringify(o));
  };
  const mark = (userId: string, list: "linked" | "declined" | "refused", eventId: string, playerId?: string) =>
    serial(async () => {
      const r = await read(userId);
      if (!r[list].includes(eventId)) r[list].push(eventId);
      if (playerId) r.players[playerId] = eventId;
      if (list !== "declined") r.declined = r.declined.filter((id) => id !== eventId);
      await write(userId, r);
      if (list === "linked") await claim(userId, [eventId]);
    });
  const lookup = async (eventId: string) => {
    try {
      return (await deps.event?.(eventId)) ?? null;
    } catch {
      return null;
    }
  };

  return {
    /** What to offer this account. Reads the phone (and public event names) only; sends no code. */
    async offer(userId: string): Promise<Offer> {
      const [saved, r, o] = await Promise.all([deps.codes.list(), read(userId), owners()]);
      // Claimed by another account on this phone: not this account's to see or link.
      const visible = saved.filter((s) => !o[s.eventId] || o[s.eventId] === userId);
      const done = new Set([...r.linked, ...r.refused]);
      const answered = new Set([...done, ...r.declined]);
      const open = visible.filter((s) => !done.has(s.eventId));
      const unlinked = await Promise.all(
        open.map(async (s): Promise<OfferItem> => {
          const ev = await lookup(s.eventId);
          return { eventId: s.eventId, name: s.name, at: s.at, eventName: ev?.name ?? null, eventDate: ev?.date ?? null, mine: o[s.eventId] === userId };
        }),
      );
      const linked = saved.filter((s) => r.linked.includes(s.eventId)).length;
      return { ask: unlinked.filter((s) => !answered.has(s.eventId)), unlinked, linked };
    },

    /**
     * Not now. These are not offered to this account again. With claim (the whole card turned
     * down), they are also kept from other accounts on this phone; without it (left unticked
     * at Link, so maybe someone else's) another account is still offered them. Sends nothing.
     */
    decline(userId: string, eventIds: string[], { claim: claimThem = true }: { claim?: boolean } = {}): Promise<void> {
      return serial(async () => {
        const r = await read(userId);
        for (const id of eventIds) if (!r.declined.includes(id)) r.declined.push(id);
        await write(userId, r);
        if (claimThem) await claim(userId, eventIds);
      });
    },

    /**
     * After the account unlinked this player: the phone's sign-up for it, if this phone linked it,
     * goes back to the by-hand list (marked as turned down, so the card doesn't ask again) and stays
     * this account's on this phone. Sends nothing. False when this phone never linked that player.
     */
    forget(userId: string, playerId: string): Promise<boolean> {
      return serial(async () => {
        const r = await read(userId);
        const eventId = r.players[playerId];
        if (!eventId) return false;
        delete r.players[playerId];
        r.linked = r.linked.filter((id) => id !== eventId);
        if (!r.declined.includes(eventId)) r.declined.push(eventId);
        await write(userId, r);
        return true;
      });
    },

    /**
     * Link these sign-ups to `userId`, the account shown when Link was tapped, one call at a
     * time. Only for a tap on Link. Before each send the code and the session are read again:
     * a cancelled sign-up, or one another account on this phone claimed, is skipped, and the
     * run stops if the session is signed out or is another account. Also stops at the first
     * answer that isn't about the sign-up itself.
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
          const owner = (await owners())[saved.eventId];
          if (owner && owner !== userId) continue;
          let live: LiveSession | null = null;
          try {
            live = await deps.session();
          } catch {
            live = null;
          }
          if (!live || live.userId !== userId) {
            result.stopped = { ...(live ? STOPPED.switched : STOPPED.signedOut) };
            result.left = todo.length - i;
            break;
          }
          // This session's own token, not a fresh read: the account checked is the account sent.
          const reply = await deps.api.post<LinkPlayerReply>(
            "/account/players",
            { eventId: saved.eventId, code: saved.code },
            { auth: "none", headers: { authorization: `Bearer ${live.token}` } },
          );
          const outcome = outcomeOf(reply);
          if (outcome === "stop") {
            result.stopped = { code: reply.ok ? "bad-reply" : reply.code, message: reply.ok ? "" : reply.message };
            result.left = todo.length - i;
            break;
          }
          result[outcome] += 1;
          await mark(userId, outcome === "linked" ? "linked" : "refused", saved.eventId, reply.ok ? reply.data.playerId : undefined);
        }
        return result;
      })();
      running.set(userId, run);
      return run.finally(() => running.delete(userId));
    },
  };
}

export type LinkSignups = ReturnType<typeof createLinkSignups>;
