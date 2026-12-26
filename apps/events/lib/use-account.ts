"use client";

// The signed-in person and their Runout account, for the account pages. The
// session comes from Supabase Auth (lib/auth.ts); the account from our own
// server (/api/v1/account) with the session's access token. States:
//   off        this build has no Supabase project: accounts aren't switched on
//   loading    reading the session or the account
//   signed-out no session on this device
//   new        signed in, but the profile and consent aren't done yet
//   ready      signed in with an account
//   error      the server couldn't answer; `message` says why, `retry` tries again

import { useCallback, useEffect, useState } from "react";
import { accountClient, type AccountClient } from "@runout/api/account-client";
import type { AccountReply } from "@runout/api/account-contract";
import { authClient, authEnabled } from "./auth.ts";

export type AccountState =
  | { kind: "off" }
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "new"; email: string; client: AccountClient; token: string; userId?: string }
  | { kind: "ready"; email: string; account: AccountReply; client: AccountClient; token: string; userId?: string }
  | { kind: "error"; message: string };

export function useAccount() {
  const [state, setState] = useState<AccountState>(authEnabled ? { kind: "loading" } : { kind: "off" });

  const load = useCallback(async () => {
    const auth = authClient();
    if (!auth) return setState({ kind: "off" });
    const { data } = await auth.auth.getSession();
    const session = data.session;
    if (!session) return setState({ kind: "signed-out" });
    const client = accountClient(session.access_token);
    const got = await client.get();
    if (!got.ok) {
      if (got.code === "not-signed-in") {
        await auth.auth.signOut({ scope: "local" });
        return setState({ kind: "signed-out" });
      }
      return setState({ kind: "error", message: got.code === "use-legacy" ? "Accounts aren't switched on here yet." : got.message });
    }
    const email = session.user.email ?? "";
    const token = session.access_token;
    // userId: the Supabase user, so a screen can tell a refreshed token (same person) from someone else.
    const who = session.user.id ? { userId: session.user.id } : {};
    setState(got.data.account ? { kind: "ready", email, account: got.data.account, client, token, ...who } : { kind: "new", email, client, token, ...who });
  }, []);

  useEffect(() => {
    const auth = authClient();
    if (!auth) return;
    const first = setTimeout(() => void load(), 0);
    // Signing in or out in another tab, a link opened here, or a refreshed token: read again.
    const { data } = auth.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void load();
    });
    return () => {
      clearTimeout(first);
      data.subscription.unsubscribe();
    };
  }, [load]);

  /** Shows a fresh account the server just answered with, without another read. */
  const show = useCallback((account: AccountReply | null) => {
    setState((now) => {
      if (now.kind !== "ready" && now.kind !== "new") return now;
      const { email, client, token } = now;
      const who = now.userId ? { userId: now.userId } : {};
      return account ? { kind: "ready", email, account, client, token, ...who } : { kind: "new", email, client, token, ...who };
    });
  }, []);

  return { state, reload: load, show };
}
