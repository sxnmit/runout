// The account screens' wiring: the phone's Supabase Auth client, the server calls in
// lib/api.ts and the secure store, handed to lib/account.ts as AccountDeps, plus a hook that
// keeps the account's state current as the person signs in and out.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import type { AccountAuthApi, ResendApi } from "./account-auth.ts";
import { afterEdit, createPendingProfiles, loadAccount, reloadsAfter, type AccountDeps, type AccountState, type EditResult } from "./account.ts";
import { api } from "./api.ts";
import { authClient } from "./auth.ts";
import { deviceStore } from "./device-store.ts";
import { phoneEmailNote } from "./sign-in-email.ts";
import { operatorKeys, signedInAccount } from "@/components/leagues/operator-app";

/** supabase-js's auth, seen as the slice the account steps use. */
export function accountAuth(): AccountAuthApi | null {
  const client = authClient();
  return client ? (client.auth as unknown as AccountAuthApi) : null;
}

/** Supabase Auth's resend, for "send the confirm email again". Null without a Supabase project. */
export function resendAuth(): ResendApi | null {
  const client = authClient();
  return client ? (client.auth as unknown as ResendApi) : null;
}

export function accountDeps(): AccountDeps {
  return {
    auth: accountAuth(),
    api,
    pending: createPendingProfiles(deviceStore()),
    emailNote: phoneEmailNote(deviceStore()),
    leagueKeys: { account: signedInAccount, forgetAccount: (id) => operatorKeys().forgetAccount(id) },
  };
}

/** The account's state, read when the screen comes into view and whenever the sign-in changes. */
export function useAccount(): { state: AccountState; reload: () => Promise<void>; applyEdit: (r: EditResult) => void } {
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

  /** After an edit: the account as the server's reply has it (unchanged on a failure), and a fresh read when the server says signed out or gone. */
  const applyEdit = useCallback(
    (r: EditResult) => {
      setState((s) => afterEdit(s, r));
      if (reloadsAfter(r)) void reload();
    },
    [reload],
  );

  return { state, reload, applyEdit };
}
