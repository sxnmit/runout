// Where and when a lives tournament is played, as its public pages say it: the
// sign-up link, the live page, the big-screen board and the phone's event
// screens. The hall comes from GET /api/v1/events/:id/hall (0247), the time from
// the event's own public copy (@runout/domain/start-time). Shared by the web and
// the phone so both say it the same way.

import type { EventHall, EventHallReply } from "./contract.ts";

/** The hall's shape, checked field by field before a page shows it. */
export function isEventHall(x: unknown): x is EventHall {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const h = x as Record<string, unknown>;
  return (
    typeof h.id === "string" &&
    /^[0-9a-f-]{36}$/i.test(h.id) &&
    typeof h.name === "string" &&
    h.name.trim() !== "" &&
    typeof h.addressLine === "string" &&
    typeof h.city === "string" &&
    typeof h.region === "string"
  );
}

/** The hall's street address on one line: "123 Queen St W, Toronto, ON". Empty parts are left out. */
export function hallAddress(h: Pick<EventHall, "addressLine" | "city" | "region">): string {
  return [h.addressLine, h.city, h.region].map((s) => s.trim()).filter(Boolean).join(", ");
}

/** The hall page's address on the web and in the app: /venues/<id>. */
export const hallPath = (h: Pick<EventHall, "id">) => `/venues/${encodeURIComponent(h.id)}`;

/**
 * How a read of an event's hall ended. `hall` null: the event isn't at a listed
 * hall. `none`: no clear answer (offline, the route missing here, a refusal, an
 * answer that can't be read). A page shows nothing for either, so a failed read
 * never stops the rest of the page.
 */
export type HallRead = { status: "hall"; hall: EventHall | null } | { status: "none" };

/** What a reply body must look like: { data: { hall: EventHall | null } }. */
export function hallOfReply(body: unknown): HallRead {
  if (typeof body !== "object" || body === null || !("data" in body)) return { status: "none" };
  const data = (body as { data: unknown }).data as EventHallReply | null;
  if (typeof data !== "object" || data === null || !("hall" in data)) return { status: "none" };
  if (data.hall === null) return { status: "hall", hall: null };
  if (!isEventHall(data.hall)) return { status: "none" };
  // Copied field by field, so nothing a later server adds reaches a page unread.
  const h = data.hall;
  return { status: "hall", hall: { id: h.id, name: h.name, addressLine: h.addressLine, city: h.city, region: h.region } };
}

type Options = { fetch?: typeof fetch; origin?: string; timeoutMs?: number };

/**
 * GET /api/v1/events/:id/hall. No key, no query string (the edge caches the plain
 * address), and no-store is not asked for, for the same reason as /rev. Never throws.
 */
export async function eventHallFromServer(id: string, opts: Options = {}): Promise<HallRead> {
  const send = opts.fetch ?? fetch;
  try {
    const response = await send(`${opts.origin ?? ""}/api/v1/events/${encodeURIComponent(id)}/hall`, {
      method: "GET",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
    if (!response.ok) return { status: "none" };
    return hallOfReply(await response.json());
  } catch {
    return { status: "none" };
  }
}
