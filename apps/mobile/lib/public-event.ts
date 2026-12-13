// Reads the public copy of one event, the same `tournaments.state` column the
// web live view reads. Read-only, with the publishable key: the director's
// private copy and key never reach this app.

export type Config = { url: string; key: string };

export type Fetched = { status: "found"; state: unknown } | { status: "missing" } | { status: "deleted" } | { status: "error" };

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
    if (state) return { status: "found", state };
    // Not there: deleted by the host, or not published yet. A database without
    // 0014_event_lifecycle.sql can't say, and the answer stays "missing".
    const asked = await request(`${config.url}/rest/v1/rpc/event_deleted`, {
      method: "POST",
      headers: { apikey: config.key, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ p_id: id }),
      signal: abort.signal,
    });
    return asked.ok && (await asked.json()) === true ? { status: "deleted" } : { status: "missing" };
  } catch {
    return { status: "error" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
