// The wiring for Me > My memberships: the app's api, the clock and whether this build can sign
// in, handed to the controller in lib/memberships.ts. Reads the list when the screen comes into
// view and again whenever the person signs in or out.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";
import { authClient } from "./auth.ts";
import { createMemberships, START, type MembershipsController, type ScreenState } from "./memberships.ts";

export type UseMemberships = { state: ScreenState; act: Omit<MembershipsController, "state"> };

export function useMemberships(): UseMemberships {
  const [state, setState] = useState<ScreenState>(START);
  // One controller for the screen's life, so a tap while a call runs is ignored.
  const [act] = useState(() => createMemberships({ api, now: Date.now, signInOn: authClient() !== null }, setState));

  useFocusEffect(
    useCallback(() => {
      void act.load();
    }, [act]),
  );

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event) => {
      // Token refreshes change nothing on the list. A sign-in or out may be another person, so
      // the old rows go before the reread.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") void act.reset();
    });
    return () => data.subscription.unsubscribe();
  }, [act]);

  return { state, act };
}
