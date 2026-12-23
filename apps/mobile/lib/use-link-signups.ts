// The link offer's wiring (PL5): lib/link-signups.ts with the device's secure store, the saved
// sign-ups and the app's api. The offer is read when the screen comes into view and the account
// is ready; codes go to the server only from link(), which the card's Link button calls.
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import type { AccountState } from "./account.ts";
import { api } from "./api.ts";
import { deviceStore } from "./device-store.ts";
import { createLinkSignups, linkSummary, type Offer } from "./link-signups.ts";
import { createSignupCodes } from "./signup-codes.ts";

const NO_OFFER: Offer = { ask: [], unlinked: [], linked: 0 };

export function useLinkSignups(account: AccountState, onLinked?: () => void | Promise<void>) {
  const flow = useMemo(() => {
    const store = deviceStore();
    return createLinkSignups({ codes: createSignupCodes(store), store, api });
  }, []);
  const userId = account.kind === "ready" ? account.account.userId : null;
  const [offer, setOffer] = useState<Offer>(NO_OFFER);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setOffer(userId ? await flow.offer(userId) : NO_OFFER);
  }, [flow, userId]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  /** For a tap on Link only. */
  const link = useCallback(
    async (eventIds: string[]) => {
      if (!userId || eventIds.length === 0) return;
      setBusy(true);
      setMessage(null);
      try {
        const result = await flow.link(userId, eventIds);
        setMessage(linkSummary(result));
        if (result.linked > 0) await onLinked?.();
      } finally {
        setBusy(false);
        await reload();
      }
    },
    [flow, userId, onLinked, reload],
  );

  const decline = useCallback(
    async (eventIds: string[]) => {
      if (!userId) return;
      await flow.decline(userId, eventIds);
      await reload();
    },
    [flow, userId, reload],
  );

  return { signedIn: userId !== null, offer, busy, message, link, decline };
}
