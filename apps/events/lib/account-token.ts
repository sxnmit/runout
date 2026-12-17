"use client";

// The signed-in account's Supabase access token, for the routes that need a
// sign-in (rankings: hide yourself, appeal, a venue manager's corrections).
// Runout has no account sign-in in this app yet: Accounts (Team A, 0100-0119)
// replaces this one hook with the real session. Until then it answers null and
// the screens say "sign in first" instead of offering a button that can't work.

import { useSyncExternalStore } from "react";

const none = () => null;
const subscribe = () => () => {};

export function useAccountToken(): string | null {
  return useSyncExternalStore(subscribe, none, none);
}
