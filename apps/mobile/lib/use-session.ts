// The signed-in person's email, kept current as Supabase Auth signs in, refreshes and out.
import { useEffect, useState } from "react";
import { authClient } from "./auth.ts";
import { signInKey } from "./sign-in-key.ts";

/** userId: the Supabase user id, for what is kept per account on this phone (league operator keys, 0043). */
export type SessionState = { status: "off" } | { status: "loading" } | { status: "out" } | { status: "in"; email: string | null; userId?: string };

export function useSession(): SessionState {
  const client = authClient();
  const [state, setState] = useState<SessionState>(client ? { status: "loading" } : { status: "off" });
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    const show = (session: { user: { id?: string; email?: string } } | null) => {
      if (!stopped) setState(session ? { status: "in", email: session.user.email ?? null, ...(session.user.id ? { userId: session.user.id } : {}) } : { status: "out" });
    };
    client.auth.getSession().then(({ data }) => show(data.session), () => show(null));
    const { data } = client.auth.onAuthStateChange((_event, session) => show(session));
    return () => {
      stopped = true;
      data.subscription.unsubscribe();
    };
  }, [client]);
  return state;
}

/** useSession as a restart key (lib/sign-in-key.ts): changes only when who is signed in changes. */
export function useSignInKey(): string | null {
  return signInKey(useSession());
}
