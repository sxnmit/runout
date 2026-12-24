// A typed client for the venue finder routes (venue-finder-contract.ts), for
// the web app now and the mobile app later. Browser-safe: it imports only the
// contracts. The public reads take a token only when someone is signed in.
// Every call answers { ok: true, data } or { ok: false, ... } in plain words
// and never throws.

import type { ApiReply } from "./contract.ts";
import type {
  AddedEventReply,
  CreatedVenueReply,
  DeletedEventReply,
  DeletedVenueReply,
  FinderReply,
  MyVenuesReply,
  VenueAccountReply,
  VenueChangedReply,
  VenueDetailReply,
  VenueEventBody,
  VenueProfileBody,
} from "./venue-finder-contract.ts";

export type VenueCall<T> =
  | { ok: true; data: T }
  /** code: the server's error code, or "offline" (no answer) or "bad-reply". field: the input the message is about. */
  | { ok: false; code: string; message: string; field: string | null; status: number };

export type VenueClientOptions = { origin?: string; fetch?: typeof fetch; timeoutMs?: number };

const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";

async function call<T>(token: string | null, method: string, path: string, body: unknown, opts: VenueClientOptions): Promise<VenueCall<T>> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, code: "offline", message: OFFLINE, field: null, status: 0 };
  }
  let reply: ApiReply<T> | null = null;
  try {
    reply = (await response.json()) as ApiReply<T>;
  } catch {
    reply = null;
  }
  if (reply && "data" in reply && response.ok) return { ok: true, data: reply.data };
  if (reply && "error" in reply && reply.error && typeof reply.error.message === "string") {
    return { ok: false, code: reply.error.code, message: reply.error.message, field: reply.error.fields?.[0]?.path ?? null, status: response.status };
  }
  return { ok: false, code: "bad-reply", message: "Something went wrong. Try again in a moment.", field: null, status: response.status };
}

export type FinderSearch = { city?: string; latitude?: number; longitude?: number; radiusKm?: number };

const at = (id: string) => `/api/v1/venue-profiles/${encodeURIComponent(id)}`;

/** `token`: the signed-in user's Supabase access token, or null when nobody is signed in (public reads only). */
export const venueClient = (token: string | null, opts: VenueClientOptions = {}) => ({
  find: (search: FinderSearch) => {
    const q = new URLSearchParams();
    if (search.latitude !== undefined && search.longitude !== undefined) {
      q.set("latitude", String(search.latitude));
      q.set("longitude", String(search.longitude));
      if (search.radiusKm !== undefined) q.set("radiusKm", String(search.radiusKm));
    }
    if (search.city) q.set("city", search.city);
    return call<FinderReply>(token, "GET", `/api/v1/finder?${q.toString()}`, undefined, opts);
  },
  get: (id: string) => call<VenueDetailReply>(token, "GET", at(id), undefined, opts),
  mine: () => call<MyVenuesReply>(token, "GET", "/api/v1/venue-profiles/mine", undefined, opts),
  create: (profile: VenueProfileBody) => call<CreatedVenueReply>(token, "POST", "/api/v1/venue-profiles", profile, opts),
  update: (id: string, profile: VenueProfileBody) => call<VenueChangedReply>(token, "PUT", at(id), profile, opts),
  setHidden: (id: string, hidden: boolean) => call<VenueChangedReply>(token, "PUT", `${at(id)}/hidden`, { hidden }, opts),
  /** Links the hall page to the venue account that owns its membership plans, or unlinks it (null). */
  linkAccount: (id: string, venueAccountId: string | null) => call<VenueAccountReply>(token, "PUT", `${at(id)}/account`, { venueAccountId }, opts),
  remove: (id: string, confirm: string) => call<DeletedVenueReply>(token, "DELETE", at(id), { confirm }, opts),
  addEvent: (id: string, event: VenueEventBody) => call<AddedEventReply>(token, "POST", `${at(id)}/events`, event, opts),
  removeEvent: (id: string, eventId: string) => call<DeletedEventReply>(token, "DELETE", `${at(id)}/events/${encodeURIComponent(eventId)}`, undefined, opts),
});

export type VenueClient = ReturnType<typeof venueClient>;
