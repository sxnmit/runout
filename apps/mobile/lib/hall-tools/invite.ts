// A venue invite on the phone: /venue-invite#<token>, the link a venue's owner sends. The
// token rides in the link's fragment, which a browser never sends to a server and Expo Router
// never puts in route params, so the invite screen reads the whole opened address and passes
// it here (as the league team invite does, components/leagues/invite.ts).
// While the person signs in or finishes their account the token waits on this phone, in its
// secure store, for a day at most (the web keeps it in localStorage the same way,
// apps/events/lib/venue-invite.ts); it is dropped once accepted or once the server says it no
// longer works. The token goes only to Runout's own server, in a POST body
// (/api/v1/invites/peek and /accept), never into an address.

import { parseInviteToken, tokenFromFragment, type InviteToken, type VenueRole } from "@runout/domain/venue-access";
import type { AcceptInviteReply, PeekInviteReply } from "@runout/api/contract";
import type { KeyStore } from "../session-store.ts";
import { linkHosts } from "../links.ts";
import { HALL_PATHS, problemOf, type HallDeps, type Problem } from "./common.ts";

export const INVITE_PATH = "/venue-invite";
/** The secure store key (letters, dots and dashes only, as expo-secure-store needs). */
export const INVITE_SLOT = "runout.venue-invite";
/** How long a waiting invite is kept on the phone: the server's own expiry is the real limit. */
export const KEEP_MS = 24 * 60 * 60 * 1000;

/**
 * The token in an invite link (https on one of Runout's hosts, or runout://venue-invite#...)
 * or a pasted bare token, else null. A look-alike site's link never counts.
 */
export function inviteTokenFrom(input: string, hosts: ReadonlySet<string> = linkHosts()): InviteToken | null {
  const text = input.trim();
  const bare = parseInviteToken(text);
  if (bare) return bare;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // Not an address and not a token.
    return null;
  }
  const path =
    url.protocol === "https:" && hosts.has(url.host)
      ? url.pathname.replace(/\/+$/, "")
      : url.protocol === "runout:"
        ? `/${url.host}${url.pathname}`.replace(/\/+$/, "")
        : null;
  if (path !== INVITE_PATH || url.username || url.password || url.search) return null;
  return tokenFromFragment(url.hash);
}

/** Keeps a link's token for after sign-in. A full or blocked store only means opening the link again. */
export async function keepInvite(store: KeyStore, token: InviteToken, now: number): Promise<void> {
  try {
    await store.setItemAsync(INVITE_SLOT, JSON.stringify({ token, at: now }));
  } catch {
    // Nothing else to do: the person can open the link again after signing in.
  }
}

/** The waiting token, or null when there is none, it is malformed, or older than KEEP_MS (then it is dropped). */
export async function waitingInvite(store: KeyStore, now: number): Promise<InviteToken | null> {
  let raw: string | null;
  try {
    raw = await store.getItemAsync(INVITE_SLOT);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { token?: unknown; at?: unknown };
    const token = parseInviteToken(parsed.token);
    if (token && typeof parsed.at === "number" && now - parsed.at <= KEEP_MS && parsed.at <= now + 60_000) return token;
  } catch {
    // Unreadable: dropped below.
  }
  await dropInvite(store);
  return null;
}

export async function dropInvite(store: KeyStore): Promise<void> {
  try {
    await store.deleteItemAsync(INVITE_SLOT);
  } catch {
    // Nothing to do.
  }
}

// ---- the accept screen --------------------------------------------------------------------

export type InviteView =
  /** No token from the link and none waiting: the screen offers a paste box. */
  | { kind: "none" }
  /** A token, not yet read (the person isn't signed in yet, or the read is on its way). */
  | { kind: "waiting" }
  | { kind: "reading" }
  | { kind: "open"; venueName: string; role: VenueRole }
  /** The server says it can't be used by this person: used, expired, another email, already on the staff, or not valid. */
  | { kind: "refused"; message: string; venueName: string | null; state: PeekInviteReply["state"] }
  | { kind: "joined"; venueId: string; venueName: string; role: VenueRole }
  | { kind: "error"; message: string };

export type InviteState = { view: InviteView; busy: boolean; problem: Problem | null };

export const INVITE_START: InviteState = { view: { kind: "none" }, busy: false, problem: null };

export const NOT_VALID_WORDS = "This invite link is not valid. Ask the venue for a new one.";

/** Turns that keep the token: a refusal the person can fix by signing in as someone else. */
const KEEP_ON: ReadonlySet<string> = new Set(["wrong-email"]);

export type InviteDeps = HallDeps & { store: KeyStore };

/**
 * The invite screen's steps. `open(token)` takes the link's token (or null) and keeps it;
 * `read()` asks the server about it once someone is signed in; `accept()` joins. One call at a
 * time; an account change (`reset`) drops whatever answer is still on its way.
 */
export function createInvite(deps: InviteDeps, emit: (s: InviteState) => void, first: InviteState = INVITE_START) {
  let state = first;
  let token: InviteToken | null = null;
  let gen = 0;
  // A read on its way: a second one (the link and the sign-in both arriving) waits for it.
  let peeking: Promise<void> | null = null;
  const set = (patch: Partial<InviteState>) => {
    state = { ...state, ...patch };
    emit(state);
  };

  /** The screen opened, with the link's token or none. A new token replaces a waiting one. */
  async function open(fromLink: InviteToken | null): Promise<void> {
    if (fromLink) {
      token = fromLink;
      await keepInvite(deps.store, fromLink, deps.now());
    } else {
      token = await waitingInvite(deps.store, deps.now());
    }
    set({ view: token ? { kind: "waiting" } : { kind: "none" }, problem: null });
  }

  /** A pasted link or token. Answers false (and says why) when it isn't one. */
  async function paste(text: string): Promise<boolean> {
    const found = inviteTokenFrom(text);
    if (!found) {
      set({ problem: { message: "That isn't a venue invite link. Paste the whole link the venue sent you.", field: "link" } });
      return false;
    }
    await open(found);
    return true;
  }

  /** Reads the invite for the signed-in person. One read at a time. */
  function read(): Promise<void> {
    if (!token || state.busy || !deps.signInOn) return Promise.resolve();
    if (peeking) return peeking;
    const running: Promise<void> = peek().finally(() => {
      if (peeking === running) peeking = null;
    });
    peeking = running;
    return running;
  }

  async function peek(): Promise<void> {
    if (!token) return;
    const g = gen;
    set({ view: { kind: "reading" }, problem: null });
    const reply = await deps.api.post<PeekInviteReply>(HALL_PATHS.peek, { token }, { auth: "required" });
    if (g !== gen) return;
    if (!reply.ok) {
      if (reply.code === "not-signed-in") return set({ view: { kind: "waiting" } });
      return set({ view: { kind: "error", message: reply.message } });
    }
    const peek = reply.data;
    if (peek.state === "open") return set({ view: { kind: "open", venueName: peek.venueName, role: peek.role } });
    if (!KEEP_ON.has(peek.state)) {
      token = null;
      await dropInvite(deps.store);
    }
    set({
      view: {
        kind: "refused",
        state: peek.state,
        message: peek.message ?? NOT_VALID_WORDS,
        venueName: peek.state === "not-valid" ? null : peek.venueName,
      },
    });
  }

  async function accept(): Promise<void> {
    if (!token || state.busy || state.view.kind !== "open") return;
    const { venueName } = state.view;
    const g = gen;
    set({ busy: true, problem: null });
    const reply = await deps.api.post<AcceptInviteReply>(HALL_PATHS.accept, { token }, { auth: "required" });
    if (g !== gen) return;
    if (!reply.ok) return set({ busy: false, problem: problemOf(reply) });
    token = null;
    await dropInvite(deps.store);
    set({ busy: false, view: { kind: "joined", venueId: reply.data.venueId, venueName, role: reply.data.role } });
  }

  /** Someone signed in or out: drop any answer on its way and read again for the new person. */
  async function reset(): Promise<void> {
    gen += 1;
    peeking = null;
    set({ busy: false, problem: null, view: token ? { kind: "waiting" } : state.view.kind === "joined" ? { kind: "none" } : state.view });
  }

  return { open, paste, read, accept, reset, state: () => state, hasToken: () => token !== null };
}

export type InviteController = ReturnType<typeof createInvite>;
