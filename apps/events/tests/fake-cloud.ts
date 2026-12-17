// A stand-in for the browser, the server's /api/v1 event routes and the
// database's old functions, for tests that run the app's own save code
// (lib/store.ts, lib/sync-event.ts, lib/flush.ts) in Node. Import it before
// any of those: store.ts reads the database address when it loads.
//
// The routes follow the save rules in packages/domain/src/save.ts (key check,
// revision check, a replay by save id); those rules are tested on the real
// handlers in packages/api/tests. Here they only need to be faithful enough
// to check what the app sends and does with each answer.

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, String(v)),
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
  },
});

export type Row = { key: string; rev: number; priv: unknown; state: unknown; lastSaveId: string | null; lastBody: string | null };
/** One request the app made: what it called and what it carried. */
export type Call = { method: string; path: string; key: string | null; saveId: string | null; body: Record<string, unknown> | null };

/** What the server's save route does with the next save, instead of its own rules. */
export type Answer = { status: number; code: string; message?: string } | "down";

export const cloud = {
  db: new Map<string, Row>(),
  calls: [] as Call[],
  /** "on": the routes answer. "legacy": they answer 503 use-legacy, as with no database set up. "down": nothing answers. */
  mode: "on" as "on" | "legacy" | "down",
  /** Overrides the save route's answer for one save; called with the save, before the rules. */
  answer: null as ((call: Call) => Answer | null) | null,
  /** Called once a save has been written, before the reply goes back (a reply in flight). */
  afterWrite: null as ((call: Call) => void) | null,
  reset() {
    this.db.clear();
    this.calls.length = 0;
    this.mode = "on";
    this.answer = null;
    this.afterWrite = null;
    items.clear();
  },
  saves: () => cloud.calls.filter((c) => c.method === "PUT" || c.path.endsWith("/rpc/save_tournament")),
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const apiError = (status: number, code: string, message = `The ${code} message.`, extra: object = {}) =>
  json(status, { error: { code, message, requestId: "req_test", fields: [], ...extra } });

function save(row: Row | undefined, id: string, key: string, priv: unknown, state: unknown, baseRev: number, saveId: string | null, body: string) {
  if (row && row.key !== key) return { kind: "wrong-key" as const };
  if (row && saveId && row.lastSaveId === saveId && row.rev === baseRev + 1) {
    return row.lastBody === body ? { kind: "saved" as const, rev: row.rev } : { kind: "save-id-reused" as const, rev: row.rev };
  }
  if (row && row.rev !== baseRev) return { kind: "stale" as const, rev: row.rev };
  const rev = (row?.rev ?? 0) + 1;
  cloud.db.set(id, { key, rev, priv, state, lastSaveId: saveId, lastBody: body });
  return { kind: "saved" as const, rev };
}

async function route(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://app.test");
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const text = typeof init.body === "string" ? init.body : null;
  const call: Call = {
    method,
    path: url.pathname + (url.searchParams.get("select") ? `?select=${url.searchParams.get("select")}` : ""),
    key: /^bearer (.+)$/i.exec(headers.get("authorization") ?? "")?.[1] ?? null,
    saveId: headers.get("idempotency-key"),
    body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
  };
  if (cloud.mode === "down") throw new TypeError("fetch failed");
  cloud.calls.push(call);

  const api = /^\/api\/v1\/events\/([^/]+)(\/rev)?$/.exec(url.pathname);
  if (api) {
    if (cloud.mode === "legacy") return apiError(503, "use-legacy");
    const [, id, rev] = api;
    const row = cloud.db.get(id);
    if (method === "GET" && rev) return json(200, { data: { rev: row?.rev ?? null } });
    if (method === "GET") {
      if (!row || row.key !== call.key) return apiError(403, "wrong-key");
      return json(200, { data: { event: row.priv, rev: row.rev } });
    }
    if (method === "PUT") {
      const forced = cloud.answer?.(call) ?? null;
      if (forced === "down") throw new TypeError("fetch failed");
      if (forced) return apiError(forced.status, forced.code, forced.message, forced.status === 409 ? { rev: row?.rev ?? 0 } : {});
      const { event, baseRev } = call.body as { event: unknown; baseRev: number };
      const result = save(row, id, call.key ?? "", event, null, baseRev, call.saveId, text ?? "");
      if (result.kind === "wrong-key") return apiError(403, "wrong-key", "That is not the director key for this event.");
      if (result.kind === "stale") return apiError(409, "stale", "Another device changed this event first. Nothing was changed.", { rev: result.rev });
      if (result.kind === "save-id-reused") return apiError(422, "save-id-reused");
      cloud.afterWrite?.(call);
      return json(200, { data: { rev: result.rev } });
    }
  }

  if (url.pathname === "/rest/v1/rpc/save_tournament") {
    const b = call.body as { p_id: string; p_key: string; p_state: unknown; p_private: unknown; p_base_rev: number };
    const result = save(cloud.db.get(b.p_id), b.p_id, b.p_key, b.p_private, b.p_state, b.p_base_rev, null, text ?? "");
    if (result.kind === "wrong-key") return json(400, { message: "wrong key" });
    if (result.kind !== "saved") return json(200, { status: "stale", rev: result.rev });
    cloud.afterWrite?.(call);
    return json(200, { status: "saved", rev: result.rev });
  }
  if (url.pathname === "/rest/v1/rpc/load_event") {
    const b = call.body as { p_id: string; p_key: string };
    const row = cloud.db.get(b.p_id);
    return row && row.key === b.p_key ? json(200, { private: row.priv, state: row.state, rev: row.rev }) : json(400, { message: "wrong key" });
  }
  if (url.pathname === "/rest/v1/tournaments") {
    const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
    const row = cloud.db.get(id);
    const found = row && (url.searchParams.get("select") === "rev" ? { rev: row.rev } : { state: row.state });
    if ((headers.get("accept") ?? "").includes("vnd.pgrst.object")) return found ? json(200, found) : json(406, { message: "no rows" });
    return json(200, found ? [found] : []);
  }
  return json(404, { message: "not in the stand-in" });
}

globalThis.fetch = route as typeof fetch;
