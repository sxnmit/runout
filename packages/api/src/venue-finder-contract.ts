// The venue finder routes' contract: request bodies as zod schemas and the
// reply shapes, shared by the server (server/venue-finder-handle.ts) and the
// browser client (venue-finder-client.ts). Errors use contract.ts's codes and
// shape. The field rules themselves (lengths, hours, https photos) are the
// domain's (packages/domain/src/venue-finder.ts), so a refusal names the field
// in the domain's words; the schemas here only fix which keys may be sent.
//
// Anyone, signed in or not:
//   GET    /api/v1/finder?city=&latitude=&longitude=&radiusKm=   listed venues near a point, else in a city
//   GET    /api/v1/venue-profiles/:id                            a listed venue's profile and upcoming events
// Signed in:
//   GET    /api/v1/venue-profiles/mine                           the venues you own, hidden ones too
//   POST   /api/v1/venue-profiles                                list a new venue (venue staff)
//   PUT    /api/v1/venue-profiles/:id                            replace its profile (owner or admin)
//   PUT    /api/v1/venue-profiles/:id/hidden                     { hidden } hide it or list it again (owner or admin)
//   DELETE /api/v1/venue-profiles/:id                            { confirm: <its name> } (owner or admin)
//   POST   /api/v1/venue-profiles/:id/events                     post an upcoming event (owner or admin); a Runout event
//                                                                at this hall or another is refused (409 conflict, field eventId)
//   DELETE /api/v1/venue-profiles/:id/events/:eventId            remove one (owner or admin)
//   PUT    /api/v1/venue-profiles/:id/account                    { venueAccountId } link the hall to the venue account
//                                                                that owns its membership plans, or null to unlink
//                                                                (linking: the hall's owner or admin who also owns
//                                                                that venue account; unlinking: an owner of the
//                                                                linked venue account, the hall's owner or an admin;
//                                                                admins also have DELETE /api/v1/admin/venue-profiles/:id/account)

import { z } from "zod";
import { Uuid } from "./contract.ts";
import type { DayHours, TableSize } from "@runout/domain/venue-finder";

const any = z.unknown().optional();

export const VenueProfileBody = z.strictObject({
  name: any,
  addressLine: any,
  city: any,
  region: any,
  postalCode: any,
  country: any,
  latitude: any,
  longitude: any,
  timezone: any,
  hours: any,
  tables: any,
  photos: any,
  phone: any,
  email: any,
  website: any,
  about: any,
});
export type VenueProfileBody = z.infer<typeof VenueProfileBody>;

export const HiddenBody = z.strictObject({ hidden: z.boolean() });
export type HiddenBody = z.infer<typeof HiddenBody>;

export const DeleteVenueBody = z.strictObject({ confirm: z.string().max(200) });
export type DeleteVenueBody = z.infer<typeof DeleteVenueBody>;

export const VenueAccountBody = z.strictObject({ venueAccountId: Uuid.nullable() });
export type VenueAccountBody = z.infer<typeof VenueAccountBody>;

export const VenueEventBody = z.strictObject({ title: any, startsAt: any, endsAt: any, eventId: any, note: any });
export type VenueEventBody = z.infer<typeof VenueEventBody>;

/** A venue as anyone may see it. */
export type VenueProfile = {
  id: string;
  name: string;
  addressLine: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  hours: DayHours[];
  tables: Record<TableSize, number>;
  photos: string[];
  phone: string;
  email: string;
  website: string;
  about: string;
  /** Only ever true for its owner or an admin: the public never sees a hidden venue. */
  hidden: boolean;
  updatedAt: string;
  /**
   * The venue account that runs this hall and owns its membership plans
   * (GET /api/v1/memberships/venues/:venueAccountId/plans), or null when its
   * staff haven't linked one.
   */
  venueAccountId: string | null;
};

/**
 * One row of a hall's upcoming list. The list is one for everyone (web, phone, the upcoming
 * events page): the Runout events put at the hall (by its director or its staff, 0181 and
 * 0243) appear by themselves as `runout` rows, and what the hall's staff posted by hand stays
 * as `posted` rows, for what Runout doesn't run. A post naming a Runout event that is at the
 * hall is folded into that event's row, so nothing shows twice.
 */
export type VenueEvent = {
  /** A posted event's id, or runout-<eventId> for a Runout row (never removable by this id). */
  id: string;
  title: string;
  /** For a day-only Runout row, the start of that day at the hall. */
  startsAt: string;
  endsAt: string | null;
  /** The Runout event's id: always for a Runout row, and on a post that links one. */
  eventId: string | null;
  note: string;
  kind: "posted" | "runout";
  /** Only the day is known (a Runout event with no start time, 2027-01-08); null otherwise. Show the day, no time. */
  day: string | null;
  /** The hall's own posts in this row: a posted row's own id, or the earlier posts of a Runout event folded into its row. Staff remove one with DELETE .../events/:eventId. */
  postedIds: string[];
  /** A Runout event still running when the page was read (only then present): it stays listed past its own day, and the row says Live now. */
  live?: true;
};

export type FinderResult = VenueProfile & {
  distanceKm: number | null;
  /** How many events the hall's page lists (its one upcoming list: posts and Runout events at the hall). */
  upcomingEvents: number;
  openNow: boolean;
};
export type FinderReply =
  | { mode: "near"; latitude: number; longitude: number; radiusKm: number; results: FinderResult[] }
  | { mode: "city"; city: string; results: FinderResult[] };

export type VenueDetailReply = {
  venue: VenueProfile;
  events: VenueEvent[];
  openNow: boolean;
  /** The caller owns it or is an admin: the page shows Edit. */
  canEdit: boolean;
  /**
   * For the hall's owner or an admin (0 for everyone else): Runout events at the hall that
   * aren't listed because they have no date yet.
   */
  undatedRunout: number;
};

export type MyVenuesReply = {
  venues: VenueProfile[];
  /** The caller holds venue staff (and has room for another venue). */
  canCreate: boolean;
  /** Why they can't, in plain words, when canCreate is false. */
  createNote: string | null;
};

export type CreatedVenueReply = { id: string };
export type VenueChangedReply = { id: string; hidden: boolean };
export type DeletedVenueReply = { id: string; deleted: true };
export type AddedEventReply = { id: string };
export type DeletedEventReply = { id: string; deleted: true };
export type VenueAccountReply = { id: string; venueAccountId: string | null };
