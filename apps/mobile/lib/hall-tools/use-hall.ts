// The wiring every hall screen shares: the app's api, the clock and whether this build can sign
// in, handed to one of the controllers in this folder. Reads when the screen comes into view
// and again whenever someone else signs in (or anyone signs out), so one person's venue never
// shows to the next on a shared phone.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import { authClient } from "../auth.ts";
import type { HallDeps } from "./common.ts";

type Controller<S> = { load: () => Promise<void>; reset: () => Promise<void>; state: () => S };

export function hallDeps(): HallDeps {
  return { api, now: Date.now, signInOn: authClient() !== null };
}

/**
 * One controller for the screen's life (made once from `make`, so a tap while a call runs is
 * ignored), its state, read on focus and reset on an account change.
 */
export function useHall<S, C extends Controller<S>>(make: (emit: (s: S) => void) => C): { state: S; act: C } {
  const [box] = useState(() => {
    let emit: (s: S) => void = () => {};
    const act = make((s) => emit(s));
    return { act, setEmit: (f: (s: S) => void) => (emit = f) };
  });
  const [state, setState] = useState<S>(() => box.act.state());
  useEffect(() => {
    box.setEmit(setState);
    return () => {
      box.setEmit(() => {});
    };
  }, [box]);

  useFocusEffect(
    useCallback(() => {
      void box.act.load();
    }, [box]),
  );

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    // Whose venue is on screen: unknown until the first answer says who is signed in.
    let shown: string | null | undefined;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const who = session?.user?.id ?? null;
      if (event === "INITIAL_SESSION") {
        shown = who;
        return;
      }
      // A token refresh changes nothing; the web's SIGNED_IN for the same person on tab focus
      // neither. A sign-out, or someone else, drops what's shown before the reread.
      if (event === "SIGNED_OUT" || (event === "SIGNED_IN" && who !== shown)) {
        shown = event === "SIGNED_OUT" ? null : who;
        void box.act.reset();
      }
    });
    return () => data.subscription.unsubscribe();
  }, [box]);

  return { state, act: box.act };
}
