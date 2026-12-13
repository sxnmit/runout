// What the stdio server connects to: a Supabase project, with the publishable
// (anon) key, so it has exactly the access the web app has and every change
// still needs the director key. Read from RUNOUT_-prefixed variables so a
// shell that has some other project's SUPABASE_URL set is never picked up.

import { createClient } from "@supabase/supabase-js";
import type { Db } from "@runout/api";

export type Config = { url: string; key: string };

// The only projects the server may talk to: staging and a local Supabase. The
// live project holds real tournaments, and until Sunny decides the server may
// run against it, it refuses to (AGENTS.md, Databases). An allowlist, so a
// mistyped or unknown project is refused too, not only the live one.
const STAGING_HOST = "wqctskqgnrhqljthjxus.supabase.co";
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
const LIVE_PROJECT = "bjoxyyokiughtvhoiijn";

const REQUEST_TIMEOUT_MS = 8000;

/** The claims of a legacy JWT key, or null when `key` is not one. */
function jwtClaims(key: string): Record<string, unknown> | null {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return claims !== null && typeof claims === "object" && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The config, or a plain-language reason the server will not start. */
export function configFromEnv(env: Record<string, string | undefined>): Config | { error: string } {
  const url = env.RUNOUT_SUPABASE_URL?.trim();
  const key = env.RUNOUT_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return { error: "Set RUNOUT_SUPABASE_URL and RUNOUT_SUPABASE_ANON_KEY to a Supabase project's URL and publishable key." };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: "RUNOUT_SUPABASE_URL is not a URL." };
  }
  const staging = parsed.protocol === "https:" && parsed.hostname === STAGING_HOST;
  const local = (parsed.protocol === "http:" || parsed.protocol === "https:") && LOCAL_HOSTS.includes(parsed.hostname);
  if (!staging && !local) return { error: `This server runs only against the staging project (https://${STAGING_HOST}) or a local Supabase.` };
  // Only a key with the web app's access: a secret key skips the database's
  // row security, which the app never does.
  if (!key.startsWith("sb_publishable_")) {
    const claims = jwtClaims(key);
    if (!claims) return { error: "Use the project's publishable key (sb_publishable_...) or its legacy anon key." };
    if (claims.ref === LIVE_PROJECT) return { error: "That key is for the live Runout project, which this server does not run against yet. Use the staging project's key." };
    if (claims.role !== "anon") return { error: "Use the project's publishable (anon) key, never a secret or service key." };
  }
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
