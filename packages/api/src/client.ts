// A typed client for the /api/v1 routes, for the web app now and the mobile
// app and MCP server later. Browser-safe: it imports only the contract.

import { SAVE_ID_HEADER, type ApiReply, type SaveEventReply } from "./contract.ts";

/**
 * How a save through the server ended.
 * - saved: stored as `rev`.
 * - stale: another device saved first; pull the newer copy.
 * - use-legacy: the route is not available here (404, 405, 501, or 503 use-legacy). Only these
 *   definite answers send the client to the old function: anything unclear may have saved.
 * - refused: the server will not take this copy as it is (400, 401, 403, 413, 415, 422). The copy stays
 *   on the device; `message` is for the director. A 422 (save-id-reused) clears with the next change,
 *   which gets a new save id.
 * - error: no clear answer (offline, timeout, 503 unavailable, 5xx). Try again later.
 */
export type ServerSave =
  | { status: "saved"; rev: number }
  | { status: "stale"; rev: number | null }
  | { status: "use-legacy" }
  | { status: "refused"; code: string; message: string }
  | { status: "error" };

export type SaveRequest = { id: string; key: string; event: { id: string }; baseRev: number; saveId: string };

const LEGACY_STATUSES = new Set([404, 405, 501]);

/** PUT /api/v1/events/:id on `origin` ("" for the page's own). Never throws. */
export async function saveEventOnServer(request: SaveRequest, opts: { origin?: string; timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<ServerSave> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}/api/v1/events/${encodeURIComponent(request.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${request.key}`, [SAVE_ID_HEADER]: request.saveId },
      body: JSON.stringify({ event: request.event, baseRev: request.baseRev }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      cache: "no-store",
    });
  } catch {
    return { status: "error" };
  }
  if (LEGACY_STATUSES.has(response.status)) return { status: "use-legacy" };
  let reply: ApiReply<SaveEventReply> | null = null;
  try {
    reply = (await response.json()) as ApiReply<SaveEventReply>;
  } catch {
    reply = null;
  }
  if (response.ok && reply && "data" in reply && Number.isInteger(reply.data?.rev)) return { status: "saved", rev: reply.data.rev };
  const error = reply && "error" in reply ? reply.error : null;
  if (response.status === 503 && error?.code === "use-legacy") return { status: "use-legacy" };
  if (response.status === 409) return { status: "stale", rev: Number.isInteger(error?.rev) ? (error?.rev as number) : null };
  if ([400, 401, 403, 413, 415, 422].includes(response.status) && error) return { status: "refused", code: error.code, message: error.message };
  return { status: "error" };
}
