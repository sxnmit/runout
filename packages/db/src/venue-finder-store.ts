// The venue finder part of the store (migrations 0190 to 0193): one short transaction
// per call, each through one of 0190's server_venue_* functions as
// runout_server. The rules are the server's (packages/domain/src/venue-finder.ts);
// these calls only read and write what it decided, and the functions repeat
// the owner-or-admin check as a bug guard. Every parameter is cast in the SQL,
// because the deployed connection sends parameters as text. A jsonb parameter
// is always an object, never a bare array (postgres.js would send an array as
// a Postgres array).

import type { Row, Sql } from "./store.ts";
import type { Run } from "./accounts-store.ts";

export type VenueHoursRow = ({ open: string; close: string } | null)[];

/** A profile as stored (what the public may see of it). */
export type VenueProfileRow = {
  id: string;
  name: string;
  addressLine: string;
  city: string;
  cityKey: string;
  region: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  hours: VenueHoursRow;
  tables: Record<string, number>;
  photos: string[];
  phone: string;
  email: string;
  website: string;
  about: string;
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
  /** The venue account (venue.venues) behind this hall, which owns its membership plans (0191), or null. */
  venueId: string | null;
};

export type VenueEventRow = { id: string; title: string; startsAt: string; endsAt: string | null; eventId: string | null; note: string };

/** One profile with the ids of its owners (for the server's checks, never sent on) and its upcoming events. */
export type VenueDetailRow = VenueProfileRow & { owners: string[]; events: VenueEventRow[] };

/** A finder result: distance only when searching near a point. */
export type VenueFoundRow = VenueProfileRow & { distanceKm: number | null; upcomingEvents: number };

/** What the server writes for a profile (the domain's VenueProfileDoc). */
export type VenueProfileWrite = Omit<VenueProfileRow, "id" | "hidden" | "createdAt" | "updatedAt" | "venueId">;
/**
 * What linking a hall page to a venue account did (0193's server_venue_profile_link):
 * not-owner, the caller isn't an owner of the account they link; held, the hall page is
 * linked to an account the caller doesn't own (and, when clearing, isn't the hall page's owner or an admin).
 */
export type VenueLinkStatus = "linked" | "unlinked" | "no-profile" | "no-venue" | "not-owner" | "held";
export type VenueEventWrite = Omit<VenueEventRow, "id">;

export interface VenueFinderStore {
  get(venueId: string, now: Date): Promise<VenueDetailRow | null>;
  owned(userId: string): Promise<VenueProfileRow[]>;
  findInCity(cityKey: string, now: Date, limit: number): Promise<VenueFoundRow[]>;
  findNear(latitude: number, longitude: number, radiusKm: number, now: Date, limit: number): Promise<VenueFoundRow[]>;
  /** The new venue's id, or "too-many" when the caller owns `max` already. */
  create(userId: string, doc: VenueProfileWrite, max: number): Promise<string | "too-many">;
  /** False: no such venue. */
  update(userId: string, venueId: string, doc: VenueProfileWrite): Promise<boolean>;
  setHidden(userId: string, venueId: string, hidden: boolean): Promise<boolean>;
  delete(userId: string, venueId: string): Promise<boolean>;
  addEvent(userId: string, venueId: string, doc: VenueEventWrite, now: Date, max: number): Promise<string | "no-venue" | "too-many">;
  deleteEvent(userId: string, venueId: string, eventId: string): Promise<boolean>;
  /**
   * The upcoming events at `now` of each listed venue among `venueIds`, in one statement
   * (GET /api/v1/events/upcoming). A hidden venue, or one that no longer exists, has no entry,
   * so a venue hidden after the finder read never shows. At most 50 events per venue, as `get`.
   */
  upcomingEvents(venueIds: string[], now: Date): Promise<Map<string, VenueEventRow[]>>;
  /** The caller's role at a venue account (owner, manager, staff), or null when they aren't on its staff. */
  accountRole(accountId: string, userId: string): Promise<string | null>;
  /** Links the hall page `venueId` to the venue account `accountId` (moving it from another hall page), or clears the link (null). */
  link(userId: string, venueId: string, accountId: string | null): Promise<VenueLinkStatus>;
}

const str = (x: unknown) => (x instanceof Date ? x.toISOString() : String(x));
const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));

const one = async <T>(sql: Sql, text: string, params: unknown[]): Promise<T> => {
  const { rows } = await sql.query<Row & { r: T }>(text, params);
  return rows[0]?.r as T;
};

function profileOf(p: Record<string, unknown>): VenueProfileRow {
  return {
    id: String(p.id),
    name: String(p.name),
    addressLine: String(p.addressLine),
    city: String(p.city),
    cityKey: String(p.cityKey),
    region: String(p.region ?? ""),
    postalCode: String(p.postalCode ?? ""),
    country: String(p.country),
    latitude: num(p.latitude),
    longitude: num(p.longitude),
    timezone: String(p.timezone),
    hours: (json<unknown[]>(p.hours) ?? []).map((d) => {
      const day = d as { open?: unknown; close?: unknown } | null;
      return day && typeof day === "object" ? { open: String(day.open), close: String(day.close) } : null;
    }),
    tables: Object.fromEntries(Object.entries(json<Record<string, unknown>>(p.tables) ?? {}).map(([k, v]) => [k, Number(v)])),
    photos: (json<unknown[]>(p.photos) ?? []).map(String),
    phone: String(p.phone ?? ""),
    email: String(p.email ?? ""),
    website: String(p.website ?? ""),
    about: String(p.about ?? ""),
    hidden: p.hidden === true,
    createdAt: str(p.createdAt),
    updatedAt: str(p.updatedAt),
    venueId: p.venueId === null || p.venueId === undefined ? null : String(p.venueId),
  };
}

const eventOf = (e: Record<string, unknown>): VenueEventRow => ({
  id: String(e.id),
  title: String(e.title),
  startsAt: new Date(str(e.startsAt)).toISOString(),
  endsAt: e.endsAt === null || e.endsAt === undefined ? null : new Date(str(e.endsAt)).toISOString(),
  eventId: (e.eventId as string | null) ?? null,
  note: String(e.note ?? ""),
});

const foundOf = (raw: unknown): VenueFoundRow[] =>
  (json<Record<string, unknown>[]>(raw) ?? []).map((p) => ({ ...profileOf(p), distanceKm: num(p.distanceKm), upcomingEvents: Number(p.upcomingEvents ?? 0) }));

/** The write as one jsonb object: postgres.js sends an object as JSON (text mode too). */
const docOf = (doc: VenueProfileWrite): Record<string, unknown> => ({ ...doc });

export function venueFinderStore(run: Run): VenueFinderStore {
  return {
    get: (venueId, now) =>
      run(async (sql) => {
        const p = json<Record<string, unknown> | null>(await one(sql, "select public.server_venue_profile_get($1::uuid, $2::timestamptz) as r", [venueId, now.toISOString()]));
        if (!p) return null;
        return {
          ...profileOf(p),
          owners: (json<unknown[]>(p.owners) ?? []).map(String),
          events: (json<Record<string, unknown>[]>(p.events) ?? []).map(eventOf),
        };
      }),
    owned: (userId) =>
      run(async (sql) => (json<Record<string, unknown>[]>(await one(sql, "select public.server_venue_profiles_owned($1::uuid) as r", [userId])) ?? []).map(profileOf)),
    findInCity: (cityKey, now, limit) =>
      run(async (sql) => foundOf(await one(sql, "select public.server_venue_find_city($1::text, $2::timestamptz, $3::integer) as r", [cityKey, now.toISOString(), limit]))),
    findNear: (latitude, longitude, radiusKm, now, limit) =>
      run(async (sql) =>
        foundOf(
          await one(
            sql,
            "select public.server_venue_find_near($1::double precision, $2::double precision, $3::double precision, $4::timestamptz, $5::integer) as r",
            [latitude, longitude, radiusKm, now.toISOString(), limit],
          ),
        ),
      ),
    create: (userId, doc, max) =>
      run(async (sql) => {
        const r = json<{ status: string; id?: string }>(
          await one(sql, "select public.server_venue_profile_create($1::uuid, $2::jsonb, $3::integer) as r", [userId, docOf(doc), max]),
        );
        return r.status === "created" ? String(r.id) : "too-many";
      }),
    update: (userId, venueId, doc) =>
      run((sql) => one<boolean>(sql, "select public.server_venue_profile_update($1::uuid, $2::uuid, $3::jsonb) as r", [userId, venueId, docOf(doc)])),
    setHidden: (userId, venueId, hidden) =>
      run((sql) => one<boolean>(sql, "select public.server_venue_profile_set_hidden($1::uuid, $2::uuid, $3::boolean) as r", [userId, venueId, hidden])),
    delete: (userId, venueId) => run((sql) => one<boolean>(sql, "select public.server_venue_profile_delete($1::uuid, $2::uuid) as r", [userId, venueId])),
    addEvent: (userId, venueId, doc, now, max) =>
      run(async (sql) => {
        const r = json<{ status: string; id?: string }>(
          await one(sql, "select public.server_venue_event_add($1::uuid, $2::uuid, $3::jsonb, $4::timestamptz, $5::integer) as r", [
            userId,
            venueId,
            { ...doc },
            now.toISOString(),
            max,
          ]),
        );
        return r.status === "added" ? String(r.id) : (r.status as "no-venue" | "too-many");
      }),
    upcomingEvents: (venueIds, now) =>
      run(async (sql) => {
        const out = new Map<string, VenueEventRow[]>();
        if (venueIds.length === 0) return out;
        // The ids as one text parameter (the deployed connection sends parameters as text, and
        // postgres.js would send a list as a Postgres array). 0190's server_venue_profile_get
        // reads each one, so the events are exactly the ones a venue's own page shows.
        const rows = json<{ venueId: string; events: unknown }[]>(
          await one(
            sql,
            `select coalesce(jsonb_agg(jsonb_build_object('venueId', x.id, 'events', x.p -> 'events') order by x.id), '[]'::jsonb) as r
               from (select v.id, public.server_venue_profile_get(v.id, $2::timestamptz) as p
                       from unnest(string_to_array($1::text, ',')::uuid[]) as v(id)) x
              where x.p is not null and not coalesce((x.p ->> 'hidden')::boolean, false)`,
            [venueIds.join(","), now.toISOString()],
          ),
        );
        for (const row of rows ?? []) out.set(String(row.venueId), (json<Record<string, unknown>[]>(row.events) ?? []).map(eventOf));
        return out;
      }),
    deleteEvent: (userId, venueId, eventId) =>
      run((sql) => one<boolean>(sql, "select public.server_venue_event_delete($1::uuid, $2::uuid, $3::uuid) as r", [userId, venueId, eventId])),
    accountRole: (accountId, userId) =>
      run(async (sql) => (await one<string | null>(sql, "select public.server_venue_role($1::uuid, $2::uuid) as r", [accountId, userId])) ?? null),
    link: (userId, venueId, accountId) =>
      run(async (sql) => {
        const r = json<{ status: VenueLinkStatus }>(
          await one(sql, "select public.server_venue_profile_link($1::uuid, $2::uuid, $3::uuid) as r", [userId, venueId, accountId]),
        );
        return r.status;
      }),
  };
}
