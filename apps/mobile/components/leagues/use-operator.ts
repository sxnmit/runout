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

/** This league's key on this phone for the signed-in account. `forget` drops it here (D-P05). */
export function useOperatorKey(leagueId: string): { access: Access; forget(): Promise<void> } {
  const account = useAccountId();
  const [access, setAccess] = useState<Access>({ state: "loading" });
  useEffect(() => {
    if (account === undefined) return;
    let stopped = false;
    const show = (a: Access) => {
      if (!stopped) setAccess(a);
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
    setAccess({ state: "none" });
  }, [leagueId]);
  return { access: account === undefined ? { state: "loading" } : access, forget };
}

/** The leagues the signed-in account may run here (none signed out). */
export function useRunnable(): { account: string | null | undefined; leagues: OperatorKey[] | null } {
  const account = useAccountId();
  const [leagues, setLeagues] = useState<OperatorKey[] | null>(null);
  useEffect(() => {
    if (account === undefined) return;
    let stopped = false;
    // Signed out reads nothing: the list isn't even looked at.
    (account ? operatorKeys().list() : Promise.resolve([])).then(
        (all) => {
          if (!stopped) setLeagues(runnable(all, account));
        },
        () => {
          if (!stopped) setLeagues([]);
        },
      );
    return () => {
      stopped = true;
    };
  }, [account]);
  return { account, leagues: account === undefined ? null : account === null ? [] : leagues };
}
