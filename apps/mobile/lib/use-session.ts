// The signed-in person's email, kept current as Supabase Auth signs in, refreshes and out.
import { useEffect, useState } from "react";
import { authClient } from "./auth.ts";

export type SessionState = { status: "off" } | { status: "loading" } | { status: "out" } | { status: "in"; email: string | null };

export function useSession(): SessionState {
  const client = authClient();
  const [state, setState] = useState<SessionState>(client ? { status: "loading" } : { status: "off" });
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    const show = (session: { user: { email?: string } } | null) => {
      if (!stopped) setState(session ? { status: "in", email: session.user.email ?? null } : { status: "out" });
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
