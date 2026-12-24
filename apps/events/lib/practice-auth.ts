"use client";

// Who is practising (issue #293, decision D-A2-01): the player's Supabase
// sign-in, read from the session the account sign-in keeps on this device.
// This is the one place the practice screens learn about sign-in, so when the
// Accounts area ships its sign-in screen and client, only this file changes.
// Runout's own store client (store.ts) keeps no session, on purpose, so this
// uses its own client that reads the stored one.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;

/** The signed-in player's access token, or null when nobody is signed in on this device (or sign-in isn't set up here). */
export async function practiceToken(): Promise<string | null> {
  if (!url || !anon) return null;
  client ??= createClient(url, anon, { auth: { persistSession: true, autoRefreshToken: true } });
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}
