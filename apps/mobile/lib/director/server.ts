// The three director routes the phone uses, through @runout/api/client (saveEventOnServer,
// loadEventFromServer, revFromServer) with the app's server origin (lib/api.ts apiBaseFromEnv
// in lib/director/device.ts). The key goes only in the Authorization header, never in the
// address. Contract: apps/mobile/tests/dms1-contract.md, "lib/director/server.ts".

import { loadEventFromServer, revFromServer, saveEventOnServer, type ServerLoad, type ServerRev, type ServerSave } from "@runout/api/client";
import { DEFAULT_TIMEOUT_MS } from "../api.ts";

export type DirectorServer = {
  /** PUT /api/v1/events/:id with the key, baseRev and the save id as Idempotency-Key. */
  save(request: { id: string; key: string; event: { id: string }; baseRev: number; saveId: string }): Promise<ServerSave>;
  /** GET /api/v1/events/:id with the key. */
  load(request: { id: string; key: string }): Promise<ServerLoad>;
  /** GET /api/v1/events/:id/rev (no key). */
  rev(id: string): Promise<ServerRev>;
};

/** `origin` null (no server set in this build): every call answers { status: "error" } and sends nothing. */
export function createDirectorServer(opts: { origin: string | null; fetch?: typeof fetch; timeoutMs?: number }): DirectorServer {
  const { origin } = opts;
  if (origin === null) {
    return {
      save: async () => ({ status: "error" }),
      load: async () => ({ status: "error" }),
      rev: async () => ({ status: "error" }),
    };
  }
  const options = { origin, timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  return {
    save: (request) => saveEventOnServer(request, options),
    load: (request) => loadEventFromServer(request, options),
    rev: (id) => revFromServer(id, options),
  };
}
