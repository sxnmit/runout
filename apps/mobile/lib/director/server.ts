// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "lib/director/server.ts".
// The three director routes the phone uses, through @runout/api/client (saveEventOnServer,
// loadEventFromServer, revFromServer) with the app's server origin (lib/api.ts apiBaseFromEnv).
// The key goes only in the Authorization header, never in the address.

import type { ServerLoad, ServerRev, ServerSave } from "@runout/api/client";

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
  const notBuilt = (name: string): never => {
    throw new Error(`DMS1: DirectorServer.${name} is not built yet (${String(opts.origin !== null)})`);
  };
  return {
    save: async () => notBuilt("save"),
    load: async () => notBuilt("load"),
    rev: async () => notBuilt("rev"),
  };
}
