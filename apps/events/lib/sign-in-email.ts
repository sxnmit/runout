// The web account page's sign-in email steps (decision 0042): the shared steps in
// @runout/domain/email-change over this site's account client and this browser's storage,
// where the address this browser asked to change to is kept until it's confirmed,
// cancelled, a day old, or this browser signs out or deletes the account
// (docs/legal/retention.md). Pure, so Node tests run it.

import type { AccountClient } from "@runout/api/account-client";
import { EMAIL_NOTE_KEY, type EmailDeps } from "@runout/domain/email-change";

/** The slice of the browser's storage the note needs. */
export type NoteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function webEmailDeps(client: AccountClient, userId: string, storage: NoteStorage | null, now?: () => number): EmailDeps {
  return {
    userId,
    read: () => client.signInEmail(),
    change: (email) => client.changeEmail(email),
    cancel: () => client.cancelEmailChange(),
    note: {
      get: async () => storage?.getItem(EMAIL_NOTE_KEY) ?? null,
      set: async (value) => storage?.setItem(EMAIL_NOTE_KEY, value),
      remove: async () => storage?.removeItem(EMAIL_NOTE_KEY),
    },
    now,
  };
}

/** This browser's storage, or null where it can't be used (private mode, a server render). */
export function browserStorage(): NoteStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Forgets this browser's note, on sign-out and account delete (lib/auth.ts signOut). Never throws. */
export function forgetEmailNote(storage: NoteStorage | null = browserStorage()): void {
  try {
    storage?.removeItem(EMAIL_NOTE_KEY);
  } catch {
    // Storage that can't be used holds nothing to forget.
  }
}
