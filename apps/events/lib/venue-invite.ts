// A venue invite link waiting on this device while its person signs in or
// finishes their account: the token from the link's fragment, kept in
// localStorage (a sign-in link can open in a new tab) for a day at most, and
// dropped once it is accepted or turned down. The token goes only to our own
// server (POST /api/v1/invites/peek and /accept), never into an address.

import { parseInviteToken, tokenFromFragment, type InviteToken } from "@runout/domain/venue-access";

export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const SLOT = "runout:venue-invite";
/** How long a waiting invite is kept on the device: the server's own expiry is the real limit. */
export const KEEP_MS = 24 * 60 * 60 * 1000;

/** Keeps a link's token for after sign-in. */
export function keepInvite(store: KeyValue | null, token: InviteToken, now: number): void {
  try {
    store?.setItem(SLOT, JSON.stringify({ token, at: now }));
  } catch {
    // Storage full or blocked: the person can open the link again after signing in.
  }
}

/** The waiting token, or null when there is none, it is malformed or older than KEEP_MS (then it is dropped). */
export function waitingInvite(store: KeyValue | null, now: number): InviteToken | null {
  if (!store) return null;
  try {
    const raw = store.getItem(SLOT);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; at?: unknown };
    const token = parseInviteToken(parsed.token);
    if (!token || typeof parsed.at !== "number" || now - parsed.at > KEEP_MS || parsed.at > now + 60_000) {
      store.removeItem(SLOT);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function dropInvite(store: KeyValue | null): void {
  try {
    store?.removeItem(SLOT);
  } catch {
    // Nothing to do.
  }
}

/** The token for the invite page: the link's fragment first, else one waiting on this device. */
export const inviteFrom = (hash: string, store: KeyValue | null, now: number): InviteToken | null => tokenFromFragment(hash) ?? waitingInvite(store, now);
