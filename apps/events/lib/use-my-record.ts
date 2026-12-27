"use client";

// The signed-in account and its first linked player record, for the public rankings ask on pages
// that don't load the account themselves (a finished event's live page). Read only when `wanted`,
// once per sign-in; signed out, no account yet or any failure: both null, and the ask stays away.

import { useEffect, useState } from "react";
import { accountClient } from "@runout/api/account-client";
import type { ListingWho } from "@runout/api/listing-ask";
import { signInKey, signInNow, useSignIn } from "./account-token.ts";

const NOBODY: ListingWho = { userId: null, playerId: null };

export function useMyRecord(wanted: boolean): ListingWho {
  const signIn = useSignIn();
  const key = signInKey(signIn);
  const [who, setWho] = useState<{ key: string; value: ListingWho } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const now = signInNow();
    if (now.kind !== "in") return;
    let live = true;
    const asked = signInKey(now);
    void accountClient(now.token)
      .get()
      .then((r) => {
        if (!live) return;
        const account = r.ok ? r.data.account : null;
        setWho({ key: asked, value: account ? { userId: now.userId, playerId: account.players[0]?.playerId ?? null } : NOBODY });
      });
    return () => {
      live = false;
    };
  }, [wanted, key]);
  // Filed under the sign-in it was read for: after a switch, nothing until the new read lands.
  return who && who.key === key ? who.value : NOBODY;
}
