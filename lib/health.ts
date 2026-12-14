// The uptime check asks the database for an event that can never exist, with a
// key that can never match. load_event looks it up and refuses with "wrong key".
// That refusal can only come from Postgres itself, so it proves the database
// answered. It reads one row at most and changes nothing.
// The id and key are both ones save_tournament refuses (the hyphen fails its id
// pattern, the key is under 16 characters), so nobody can register the probe
// event and make the check report down for good.
export const PROBE = { p_id: "health-check", p_key: "health" } as const;

export type Health = { ok: true } | { ok: false; reason: "not configured" | "database" | "unreachable" };

/** Judges the database's answer to the probe. Pure, so it can be tested without a network. */
export function judgeProbe(status: number, body: unknown): Health {
  const code = body && typeof body === "object" && "code" in body ? (body as { code: unknown }).code : undefined;
  // P0001 is a raise from inside the function: Postgres ran it.
  if (status === 400 && code === "P0001") return { ok: true };
  return { ok: false, reason: "database" };
}
