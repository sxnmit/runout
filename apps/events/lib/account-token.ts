"use client";

// The signed-in person's Supabase access token, for the routes that need a
// sign-in (rankings: hide yourself, appeal, a hall's rankings desk). It used
// to be a stand-in that always answered null, so those screens never worked on
// the web; now it follows this browser's real Supabase session (lib/auth.ts)
// through lib/sign-in-source.ts, refreshed tokens included.
//
//   useSignIn()       off, loading, signed-out, or in with the token and user id
//   useAccountToken() the token, or null while loading or signed out
//   tokenNow()        the newest token at the moment a button sends a call
//   signInNow()       the whole state at that moment (key and token from one read)

import { useSyncExternalStore } from "react";
import { authClient } from "./auth.ts";
import { LOADING, signInSource, type SignInSource, type SignInState } from "./sign-in-source.ts";

export { signInKey, type SignInState } from "./sign-in-source.ts";

let shared: SignInSource | null = null;
/** Off the browser (the server's render) nothing is kept: the server only ever answers loading. */
const serverSource = signInSource(null);

function source(): SignInSource {
  if (typeof window === "undefined") return serverSource;
  shared ??= signInSource(authClient()?.auth ?? null);
  return shared;
}

const onServer = () => LOADING;

export function useSignIn(): SignInState {
  const s = source();
  return useSyncExternalStore(s.subscribe, s.get, onServer);
}

export function useAccountToken(): string | null {
  const s = useSignIn();
  return s.kind === "in" ? s.token : null;
}

export const tokenNow = (): string | null => source().token();

/** Who is signed in at this moment, for a call whose answer is filed under that person. */
export const signInNow = (): SignInState => source().get();
