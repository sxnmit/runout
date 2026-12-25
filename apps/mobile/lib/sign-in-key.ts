// Who is signed in on this phone, as one short value a screen can restart on: null while the
// sign-in is still being read, and a new value whenever someone signs in, out or as someone else.
// A token refresh keeps the same value. It's the Supabase user id, never the email, so no
// contact detail reaches the screens that restart on it. Pure, so tests run it without Supabase.
import type { SessionState } from "./use-session.ts";

export const signInKey = (s: SessionState): string | null => (s.status === "loading" ? null : s.status === "in" ? `in:${s.userId ?? "unknown"}` : s.status);
