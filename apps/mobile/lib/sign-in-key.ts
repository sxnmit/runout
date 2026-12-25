// Who is signed in on this phone, as one short value a screen can restart on: null while the
// sign-in is still being read, and a new value whenever someone signs in, out or as someone else.
// A token refresh keeps the same value. Pure, so tests run it without Supabase.
import type { SessionState } from "./use-session.ts";

export const signInKey = (s: SessionState): string | null => (s.status === "loading" ? null : s.status === "in" ? `in:${s.email ?? ""}` : s.status);
