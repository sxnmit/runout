// Reads the public copy of one event, the same `tournaments.state` column the
// web live view reads. Read-only, with the publishable key: the director's
// private copy and key never reach this app.

export type Config = { url: string; key: string };

export type Fetched = { status: "found"; state: unknown } | { status: "missing" } | { status: "error" };

const REQUEST_TIMEOUT_MS = 8000;

/**
 * Expo inlines EXPO_PUBLIC_ variables when it bundles the app, so they must be
 * read with these exact names. Null until both are set in apps/mobile/.env.
 */
export function configFromEnv(): Config | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? { url: url.replace(/\/+$/, ""), key } : null;
}

/** `signal` cancels the request, for a screen that closes while it is pending. */
export async function fetchPublicEvent(
  id: string,
  config: Config,
  { request = fetch, signal }: { request?: typeof fetch; signal?: AbortSignal } = {},
): Promise<Fetched> {
  const query = `select=state&id=eq.${encodeURIComponent(id)}`;
  // Venue wifi stalls more often than it fails. Give up instead of hanging.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  const cancel = () => abort.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel);
  try {
    const res = await request(`${config.url}/rest/v1/tournaments?${query}`, {
      headers: { apikey: config.key, Accept: "application/json" },
      signal: abort.signal,
    });
    if (!res.ok) return { status: "error" };
    const rows = (await res.json()) as { state?: unknown }[];
    const state = rows[0]?.state;
    return state ? { status: "found", state } : { status: "missing" };
  } catch {
    return { status: "error" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
