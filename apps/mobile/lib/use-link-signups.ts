// The link offer's wiring (PL5): lib/link-signups.ts with the device's secure store, the saved
// sign-ups, the app's api and the live Supabase session. The offer is read when the screen
// comes into view and the account is ready; codes go to the server only from link(), which
// the card's Link button calls.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import type { AccountState } from "./account.ts";
import { api } from "./api.ts";
import { authClient } from "./auth.ts";
import { deviceStore } from "./device-store.ts";
import { createLinkSignups, linkSummary, type LinkSignups, type LiveSession, type Offer } from "./link-signups.ts";
import { eventFacts } from "./my-signups.ts";
import { createSeenStore } from "./my-signups-seen.ts";
import { configFromEnv, fetchPublicEvent } from "./public-event.ts";
import { createSignupCodes } from "./signup-codes.ts";

const NO_OFFER: Offer = { ask: [], unlinked: [], linked: 0 };

async function liveSession(): Promise<LiveSession | null> {
  const client = authClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  const s = data.session;
  return s?.user?.id && s.access_token ? { userId: s.user.id, token: s.access_token } : null;
}

// One flow for the whole app, so Me and My sign-ups share the double-tap guard and the marks queue.
let shared: LinkSignups | null = null;
function flowOf(): LinkSignups {
  if (!shared) {
    const store = deviceStore();
    const seen = createSeenStore(store);
    const config = configFromEnv();
    shared = createLinkSignups({
      codes: createSignupCodes(store),
      store,
      api,
      session: liveSession,
      // What My sign-ups last saw, else the event's public copy (no code is sent for this).
      event: async (eventId) => {
        const known = await seen.get(eventId);
        if (known?.eventName) return { name: known.eventName, date: known.date };
        if (!config) return null;
        const got = await fetchPublicEvent(eventId, config);
        const facts = got.status === "found" ? eventFacts(got.state) : null;
        return facts ? { name: facts.name, date: facts.date } : null;
      },
    });
  }
  return shared;
}

export function useLinkSignups(account: AccountState, onLinked?: () => void | Promise<void>) {
  const flow = flowOf();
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

  /** For a tap on Link only. `passed` are the ones shown and left unticked. */
  const link = useCallback(
    async (eventIds: string[], passed: string[] = []) => {
      if (!userId || eventIds.length === 0) return;
      setBusy(true);
      setMessage(null);
      try {
        if (passed.length > 0) await flow.decline(userId, passed, { claim: false });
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

/** After an unlink on the Account screen: puts this phone's sign-up for that player back in My sign-ups' by-hand list. */
export async function forgetUnlinked(userId: string, playerId: string): Promise<void> {
  try {
    await flowOf().forget(userId, playerId);
  } catch {
    // Only the phone's offer list; the account itself is already unlinked.
  }
}
