import { judgeProbe, PROBE, type Health } from "@/lib/health";

// Always run on request. A cached answer would say the database is up when it is not.
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 5000;

function reply(health: Health) {
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return reply({ ok: false, reason: "not configured" });
  try {
    const res = await fetch(new URL("/rest/v1/rpc/load_event", url), {
      method: "POST",
      headers: { apikey: anon, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" },
      body: JSON.stringify(PROBE),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await res.json().catch(() => null);
    return reply(judgeProbe(res.status, body));
  } catch {
    return reply({ ok: false, reason: "unreachable" });
  }
}
