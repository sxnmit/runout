// Who may run a league on this phone, for the operator screens (docs/decisions/0043 D-P02):
// the device key kept for the league, only while the account that got it is signed in.
// Signed out, signed in as someone else or nothing held: no key, and the screen shows no tools.

import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/lib/use-session";
import { operatorKeys } from "./operator-app.ts";
import { keyFor, runnable, type OperatorKey } from "./operator-keys.ts";

export type Access = { state: "loading" } | { state: "signed-out" } | { state: "none" } | { state: "ready"; key: string; held: OperatorKey };

/** The account signed in now, or null; undefined while the sign-in is still being read. */
export function useAccountId(): string | null | undefined {
  const s = useSession();
  if (s.status === "loading") return undefined;
  return s.status === "in" ? (s.userId ?? null) : null;
}

/**
 * This league's key on this phone for the signed-in account. `forget` drops it here (D-P05).
 * Each answer remembers the account it was read for: after a switch or a sign-out, the old
 * account's key is never handed to a render, which sees loading until the new read lands.
 */
export function useOperatorKey(leagueId: string): { access: Access; forget(): Promise<void> } {
  const account = useAccountId();
  const [read, setRead] = useState<{ account: string | null; leagueId: string; access: Access } | null>(null);
  useEffect(() => {
    if (account === undefined) return;
    let stopped = false;
    const show = (a: Access) => {
      if (!stopped) setRead({ account, leagueId, access: a });
    };
    // Signed out reads nothing: no key is even looked at.
    (account ? operatorKeys().get(leagueId) : Promise.resolve(null)).then(
      (held) => {
        if (!account) return show({ state: "signed-out" });
        const key = keyFor(held, account);
        show(key && held ? { state: "ready", key, held } : { state: "none" });
      },
      () => show({ state: "none" }),
    );
    return () => {
      stopped = true;
    };
  }, [account, leagueId]);
  const forget = useCallback(async () => {
    await operatorKeys()
      .remove(leagueId)
      .catch(() => undefined);
    setRead({ account: account ?? null, leagueId, access: { state: "none" } });
  }, [account, leagueId]);
  return { access: answerFor(read, account, leagueId), forget };
}

/** The answer for the account and league now, or loading while it is still being read (pure, for tests). */
export function answerFor(read: { account: string | null; leagueId: string; access: Access } | null, account: string | null | undefined, leagueId: string): Access {
  if (account === undefined || !read || read.account !== account || read.leagueId !== leagueId) return { state: "loading" };
  return read.access;
}

/** The leagues the signed-in account may run here (none signed out), never another account's list. */
export function useRunnable(): { account: string | null | undefined; leagues: OperatorKey[] | null } {
  const account = useAccountId();
  const [read, setRead] = useState<{ account: string; leagues: OperatorKey[] } | null>(null);
  useEffect(() => {
    if (!account) return;
    let stopped = false;
    operatorKeys()
      .list()
      .then(
        (all) => {
          if (!stopped) setRead({ account, leagues: runnable(all, account) });
        },
        () => {
          if (!stopped) setRead({ account, leagues: [] });
        },
      );
    return () => {
      stopped = true;
    };
  }, [account]);
  return { account, leagues: listFor(read, account) };
}

/** The list for the account now: empty signed out, null while it is still being read (pure, for tests). */
export function listFor(read: { account: string; leagues: OperatorKey[] } | null, account: string | null | undefined): OperatorKey[] | null {
  if (account === undefined) return null;
  if (account === null) return [];
  return read && read.account === account ? read.leagues : null;
}
