// The account screens' wiring: the phone's Supabase Auth client, the server calls in
// lib/api.ts and the secure store, handed to lib/account.ts as AccountDeps, plus a hook that
// keeps the account's state current as the person signs in and out.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import type { AccountAuthApi } from "./account-auth.ts";
import { createPendingProfiles, loadAccount, type AccountDeps, type AccountState } from "./account.ts";
import { api } from "./api.ts";
import { authClient } from "./auth.ts";
import { deviceStore } from "./device-store.ts";
import { phoneEmailNote } from "./sign-in-email.ts";

/** supabase-js's auth, seen as the slice the account steps use. */
export function accountAuth(): AccountAuthApi | null {
  const client = authClient();
  return client ? (client.auth as unknown as AccountAuthApi) : null;
}

export function accountDeps(): AccountDeps {
  return { auth: accountAuth(), api, pending: createPendingProfiles(deviceStore()), emailNote: phoneEmailNote(deviceStore()) };
}

/** The account's state, read when the screen comes into view and whenever the sign-in changes. */
export function useAccount(): { state: AccountState; reload: () => Promise<void> } {
  const [state, setState] = useState<AccountState>(() => (authClient() ? { kind: "loading" } : { kind: "off" }));
  const reload = useCallback(async () => {
    setState(await loadAccount(accountDeps()));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event) => {
      // Token refreshes change nothing the screens show.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void reload();
    });
    return () => data.subscription.unsubscribe();
  }, [reload]);

  return { state, reload };
}
