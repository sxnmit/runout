// The phone's sign-in email steps (decision 0042): the shared steps in
// @runout/domain/email-change over lib/api.ts's /account/email routes and the device's
// secure store (the browser's storage on the web build), where the address this phone asked
// to change to is kept until it's confirmed, cancelled, a day old, or the phone signs out or
// deletes the account (docs/legal/retention.md). Same rules and words as the web account page. Pure (the api
// and the store are passed in), so Node tests run it.
import type { SignInEmailReply } from "@runout/api/account-contract";
import { EMAIL_NOTE_KEY, type EmailCall, type EmailDeps } from "@runout/domain/email-change";
import type { Api, ApiCall } from "./api.ts";
import type { KeyStore } from "./session-store.ts";

const asCall = (r: ApiCall<SignInEmailReply>): EmailCall => (r.ok ? { ok: true, data: r.data } : { ok: false, code: r.code, message: r.message, field: r.field });

export function phoneEmailDeps(api: Api, userId: string, store: KeyStore, now?: () => number): EmailDeps {
  return {
    userId,
    read: async () => asCall(await api.get<SignInEmailReply>("/account/email", { auth: "required" })),
    change: async (email) => asCall(await api.post<SignInEmailReply>("/account/email", { email }, { auth: "required" })),
    cancel: async () => asCall(await api.delete<SignInEmailReply>("/account/email", undefined, { auth: "required" })),
    note: {
      get: () => store.getItemAsync(EMAIL_NOTE_KEY),
      set: (value) => store.setItemAsync(EMAIL_NOTE_KEY, value),
      remove: () => store.deleteItemAsync(EMAIL_NOTE_KEY),
    },
    now,
  };
}

/** This phone's note, for sign-out and account delete to forget (lib/account.ts AccountDeps.emailNote). */
export function phoneEmailNote(store: KeyStore): { remove(): Promise<void> } {
  return { remove: () => store.deleteItemAsync(EMAIL_NOTE_KEY) };
}
