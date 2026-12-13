// What the stdio server connects to: a Supabase project, with the publishable
// (anon) key, so it has exactly the access the web app has and every change
// still needs the director key. Read from RUNOUT_-prefixed variables so a
// shell that has some other project's SUPABASE_URL set is never picked up.

import { createClient } from "@supabase/supabase-js";
import type { Db } from "@runout/api";

export type Config = { url: string; key: string };

// The live project holds real tournaments. Until Sunny decides the server may
// run against it, it refuses to (AGENTS.md, Databases).
const LIVE_PROJECT = "bjoxyyokiughtvhoiijn";

const REQUEST_TIMEOUT_MS = 8000;

/** The role a legacy JWT key carries, or null when `key` is not one. */
function jwtRole(key: string): string | null {
  const payload = key.split(".")[1];
  if (!payload) return null;
  try {
    const role: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

/** The config, or a plain-language reason the server will not start. */
export function configFromEnv(env: Record<string, string | undefined>): Config | { error: string } {
  const url = env.RUNOUT_SUPABASE_URL?.trim();
  const key = env.RUNOUT_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return { error: "Set RUNOUT_SUPABASE_URL and RUNOUT_SUPABASE_ANON_KEY to a Supabase project's URL and publishable key." };
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return { error: "RUNOUT_SUPABASE_URL is not a URL." };
  }
  if (host.split(".").includes(LIVE_PROJECT)) return { error: "This server does not run against the live Runout project yet. Use the staging project." };
  // A secret key skips the database's row security, which the app never does.
  if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") return { error: "Use the project's publishable (anon) key, never a secret key." };
  return { url: url.replace(/\/+$/, ""), key };
}

/** A Supabase client as @runout/api's Db, the same way apps/events/lib/signup-api.ts wraps it. */
export function supabaseDb({ url, key }: Config): Db {
  const c = createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) }) },
  });
  return {
    rpc: (fn, args) => c.rpc(fn, args),
    publicEvent: (id) => c.from("tournaments").select("state, rev").eq("id", id).maybeSingle(),
  };
}
