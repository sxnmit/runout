// "Get called to my table" on the phone (PH8): the one permission ask after a sign-up, the
// saving of this phone's push token for that sign-up, the "You won't be called" banner rule
// and the reading of a tapped notification. Pure: everything native (expo-notifications,
// react-native) comes in as a PushNative, so Node tests run it with a stand-in.
// lib/push-device.ts is the app's real one.
// Privacy: the sign-up code and the push token go only to the Runout server, in the body of
// the push-token call (packages/api/src/push-contract.ts). Nothing here logs either.

import { isPushData, pushPath, type PushTokenBody, type PushTokenDeleteBody } from "@runout/api/push-contract";
import { route, type Api } from "./api.ts";
import { storeKey, type KeyStore } from "./session-store.ts";
import type { SignupCodes } from "./signup-codes.ts";

export type PushPermission = "granted" | "denied" | "undetermined" | "unavailable";

/** Everything native, so tests pass a stand-in. lib/push-device.ts is the real one. */
export interface PushNative {
  permission(): Promise<PushPermission>;
  request(): Promise<PushPermission>;
  /** The Expo push token, or null when this build can't get one (no EAS project id, simulator, web). */
  token(): Promise<string | null>;
  /** Makes the Android "calls" channel (PUSH_CHANNEL_ID). No-op elsewhere. */
  setupChannel(): Promise<void>;
  openSettings(): Promise<void>;
  /** Taps while the app runs; returns the unsubscribe. */
  onTap(listener: (data: unknown) => void): () => void;
  /** The tap that opened the app from closed, once, or null. */
  firstTap(): Promise<unknown | null>;
}

/** Stored in the device store under "runout:push-asked": "1" once the app asked. */
export const ASKED_KEY = "runout:push-asked";

export type AfterRegister = "saved" | "declined" | "denied-before" | "no-code" | "no-token" | "not-available" | "failed";

/** Pure: the banner rule, for tests. Asked before and not granted, or denied. Never where push can't work at all. */
export function bannerFor(permission: PushPermission, asked: boolean): boolean {
  if (permission === "denied") return true;
  if (permission === "undetermined") return asked;
  return false;
}

/** The push-token route of one event (PUSH_TOKEN_PATH on the server). */
export const pushTokenRoute = (eventId: string) => route`/events/${eventId}/signups/push-token`;

// The secure store refuses ":" in a key, so the flag is kept under storeKey(ASKED_KEY).
const askedKey = storeKey(ASKED_KEY);

/** A permission read that fails counts as "can't do push here". */
async function safely(read: () => Promise<PushPermission>): Promise<PushPermission> {
  try {
    return await read();
  } catch {
    return "unavailable";
  }
}

export function createPush(deps: { native: PushNative; api: Api; codes: SignupCodes; flags: KeyStore }) {
  const { native, api, codes, flags } = deps;
  const asked = async () => {
    try {
      return (await flags.getItemAsync(askedKey)) === "1";
    } catch {
      // A store that can't be read: act as if we asked, so the app never asks twice.
      return true;
    }
  };

  // One at a time, so two sign-ups in a row can't both see "not asked yet" and ask twice.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  async function register(eventId: string): Promise<AfterRegister> {
    // A "listed" sign-up (put on the list by the director) has no code on this phone: nothing to tie a token to.
    const saved = await codes.get(eventId);
    if (!saved) return "no-code";

    let permission = await safely(() => native.permission());
    if (permission === "unavailable") return "not-available";
    // Android 13 shows the ask only once a channel exists, so the channel comes first.
    try {
      await native.setupChannel();
    } catch {
      // No channel: Android sends on its default one. Not a reason to skip the token.
    }

    if (permission !== "granted") {
      if (permission === "denied") return "denied-before";
      if (await asked()) return "denied-before";
      // Written before the ask, so a crash in the middle never asks a second time.
      try {
        await flags.setItemAsync(askedKey, "1");
      } catch {
        // Can't remember the ask: don't ask, or the app would ask on every sign-up.
        return "failed";
      }
      permission = await safely(() => native.request());
      if (permission !== "granted") return "declined";
    }

    let token: string | null;
    try {
      token = await native.token();
    } catch {
      token = null;
    }
    if (!token) return "no-token";

    const body: PushTokenBody = { code: saved.code, token };
    const reply = await api.post<unknown>(pushTokenRoute(eventId), body, { auth: "none" });
    if (reply.ok) return "saved";
    return reply.code === "use-legacy" ? "not-available" : "failed";
  }

  return {
    /** Asks once ever (ASKED_KEY), then saves the token through POST push-token with this event's code. Never throws. */
    afterRegister(eventId: string): Promise<AfterRegister> {
      return serial(() => register(eventId)).catch((): AfterRegister => "failed");
    },

    /** Whether the "You won't be called to your table" banner shows: asked before and not granted, or denied. */
    async bannerShown(): Promise<boolean> {
      const permission = await safely(() => native.permission());
      return bannerFor(permission, await asked());
    },

    /** DELETE push-token for this event's code (for PH3's cancel, optional: the server also drops it). Never throws. */
    async forget(eventId: string): Promise<void> {
      try {
        const saved = await codes.get(eventId);
        if (!saved) return;
        const body: PushTokenDeleteBody = { code: saved.code };
        await api.delete<unknown>(pushTokenRoute(eventId), body, { auth: "none" });
      } catch {
        // The server drops the token itself when the sign-up is withdrawn.
      }
    },
  };
}

export type Push = ReturnType<typeof createPush>;

/** The in-app path a tapped notification opens, or null for data we didn't send. */
export function tapPath(data: unknown): string | null {
  return isPushData(data) ? pushPath(data) : null;
}

// Per native: whether its first tap was read, and the opener listening now (a root that
// remounts, as React's strict mode does, hands the first tap to the newest one).
const firstTapRead = new WeakSet<PushNative>();
const openers = new WeakMap<PushNative, (path: string) => void>();

/**
 * Opens what a tap points at: the tap that opened the app from closed (read once per native,
 * however often the root remounts) and every tap while it runs. Data we didn't send is
 * ignored. Returns the unsubscribe.
 */
export function listenForTaps(native: PushNative, open: (path: string) => void): () => void {
  openers.set(native, open);
  const go = (data: unknown) => {
    const path = tapPath(data);
    const opener = openers.get(native);
    if (path && opener) opener(path);
  };
  const off = native.onTap(go);
  if (!firstTapRead.has(native)) {
    firstTapRead.add(native);
    native.firstTap().then(go, () => {
      // No first tap to read (web, or the module isn't there): the app opened normally.
    });
  }
  return () => {
    if (openers.get(native) === open) openers.delete(native);
    off();
  };
}
