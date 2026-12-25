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
    // Whose list is on screen: undefined until the first answer says who is signed in.
    let shown: string | null | undefined;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const who = session?.user?.id ?? null;
      if (event === "INITIAL_SESSION") {
        shown = who;
        return;
      }
      // Token refreshes change nothing on the list. On the web, supabase-js also sends SIGNED_IN
      // for the same person each time they come back to the tab, so a sign-in resets only when
      // it's someone else (or nobody was known yet); a running cancel or remove keeps its notice.
      // A sign-out always drops the rows before the reread.
      if (event === "SIGNED_OUT" || (event === "SIGNED_IN" && who !== shown)) {
        shown = event === "SIGNED_OUT" ? null : who;
        void act.reset();
      }
    });
    return () => data.subscription.unsubscribe();
  }, [act]);

  return { state, act };
}
