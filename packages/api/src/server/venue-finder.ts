// The venue finder through the server: the use cases behind /api/v1/finder and
// /api/v1/venue-profiles. The caller is a user id verified from their Supabase
// token, or nobody for the public reads. Their roles come from the accounts
// table; what they may do is @runout/domain/venue-finder's mayDo, asked here
// before any write. Migration 0190's functions ask again as a bug guard.
// No HTTP here (venue-finder-handle.ts) and no SQL (packages/db/src/venue-finder-store.ts).

import { rolesOf, type Role } from "@runout/domain/accounts";
import {
  checkFinderQuery,
  checkVenueEvent,
  checkVenueProfile,
  deleteConfirmed,
  hallEvents,
  isOpenAt,
  isAdmin,
  mayDo,
  linkRefusal,
  mayView,
  MAX_OWNED_VENUES,
  MAX_RESULTS,
  MAX_UPCOMING_EVENTS,
  runoutFromDay,
  TABLE_SIZES,
  type HallEvent,
  type TableSize,
} from "@runout/domain/venue-finder";
import type { AccountStore, VenueDetailRow, VenueFinderStore, VenueFoundRow, VenueProfileRow } from "@runout/db/server";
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
  VenueProfile,
  VenueProfileBody,
} from "../venue-finder-contract.ts";
import type { ErrorCode } from "../contract.ts";

export type VenueOutcome<T> = { ok: true; reply: T } | { ok: false; code: ErrorCode; message: string; field?: string };

const ok = <T>(reply: T): VenueOutcome<T> => ({ ok: true, reply });
const no = (code: ErrorCode, message: string, field?: string): VenueOutcome<never> => ({ ok: false, code, message, ...(field ? { field } : {}) });

/** The same answer for "no such venue" and "hidden and not yours", so a hidden venue's id gives nothing away. */
export const NO_VENUE = "There is no such venue, or it isn't listed right now.";
export const NOT_STAFF = "Only venue staff can list a venue. Ask a Runout admin to add the venue staff role to your account.";
export const NOT_YOURS = "Only this venue's owner or a Runout admin can change it.";
const NO_ACCOUNT = "Finish making your account first.";
export const NOT_ACCOUNT_OWNER = "Only an owner of that venue account can link it to a hall page.";
export const NO_VENUE_ACCOUNT = "There is no such venue account.";
export const LINK_HELD = "This hall page is linked to a venue account you don't own. Only an owner of that venue account, the hall page's owner or a Runout admin can unlink it, and only an owner of that account can change it.";
const NOT_ADMIN = "Only a Runout admin can do this.";
export const RUNOUT_HERE = "That Runout event is at this hall, so it's already on the hall's list by itself. Post here only what Runout doesn't run.";
export const RUNOUT_ELSEWHERE = "That Runout event is at another hall, so it can't go on this hall's list.";

/**
 * A hall's one upcoming list (@runout/domain/venue-finder hallEvents): its posted events and
 * the Runout events put at the venue account behind it, in the hall's own time zone. A hall
 * page with no venue account linked has only its posts. One more read when it has one.
 */
export async function hallList(store: VenueFinderStore, row: Pick<VenueDetailRow, "venueId" | "timezone" | "events">, now: number): Promise<{ events: HallEvent[]; undated: number }> {
  const runout = row.venueId ? ((await store.runoutAt([row.venueId], runoutFromDay(now))).get(row.venueId) ?? []) : [];
  return hallEvents(row.events, runout, row.timezone, now);
}

/** The caller's roles: none when signed out or before they make an account. */
export async function rolesFor(accounts: AccountStore | undefined, userId: string | null): Promise<Role[] | null> {
  if (!userId || !accounts) return [];
  const row = await accounts.get(userId);
  return row ? rolesOf(row.roles) : null;
}

function profileOf(row: VenueProfileRow): VenueProfile {
  const tables = Object.fromEntries(TABLE_SIZES.map((size) => [size, Number(row.tables[size] ?? 0)])) as Record<TableSize, number>;
  return {
    id: row.id,
    name: row.name,
    addressLine: row.addressLine,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    latitude: row.latitude,
    longitude: row.longitude,
    timezone: row.timezone,
    hours: row.hours,
    tables,
    photos: row.photos,
    phone: row.phone,
    email: row.email,
    website: row.website,
    about: row.about,
    hidden: row.hidden,
    updatedAt: row.updatedAt,
    venueAccountId: row.venueId,
  };
}

const openNow = (row: VenueProfileRow, now: number) => {
  try {
    return isOpenAt(row.hours, row.timezone, new Date(now));
  } catch {
    return false;
  }
};

/**
 * Each found hall's count of upcoming events as its own page lists them (hallList), so a
 * finder card never says fewer than the page shows. A hall with no venue account linked keeps
 * the finder's own count of its posts. Two more reads, and only when a found hall is linked.
 */
async function listCounts(store: VenueFinderStore, rows: VenueFoundRow[], now: number): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const linked = rows.filter((r) => r.venueId !== null);
  if (linked.length === 0) return counts;
  const withPosts = linked.filter((r) => r.upcomingEvents > 0).map((r) => r.id);
  const posted = withPosts.length > 0 ? await store.upcomingEvents(withPosts, new Date(now)) : new Map();
  const runout = await store.runoutAt([...new Set(linked.map((r) => r.venueId!))], runoutFromDay(now));
  for (const r of linked) {
    const posts = r.upcomingEvents > 0 ? posted.get(r.id) : [];
    // No entry: hidden or deleted since the finder read; its own count stands.
    if (posts) counts.set(r.id, hallEvents(posts, runout.get(r.venueId!) ?? [], r.timezone, now).events.length);
  }
  return counts;
}

export async function findVenues(store: VenueFinderStore, query: Record<string, string | null>, now: number): Promise<VenueOutcome<FinderReply>> {
  const checked = checkFinderQuery(query);
  if (!checked.ok) return no("invalid", checked.message, checked.field);
  const q = checked.value;
  const at = new Date(now);
  if (q.mode === "near") {
    const rows = await store.findNear(q.latitude, q.longitude, q.radiusKm, at, MAX_RESULTS);
    const counts = await listCounts(store, rows, now);
    return ok({
      mode: "near",
      latitude: q.latitude,
      longitude: q.longitude,
      radiusKm: q.radiusKm,
      results: rows.map((r) => ({ ...profileOf(r), distanceKm: r.distanceKm, upcomingEvents: counts.get(r.id) ?? r.upcomingEvents, openNow: openNow(r, now) })),
    });
  }
  const rows = await store.findInCity(q.cityKey, at, MAX_RESULTS);
  const counts = await listCounts(store, rows, now);
  return ok({
    mode: "city",
    city: q.city,
    results: rows.map((r) => ({ ...profileOf(r), distanceKm: null, upcomingEvents: counts.get(r.id) ?? r.upcomingEvents, openNow: openNow(r, now) })),
  });
}

export async function venueDetail(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { venueId: string | null; userId: string | null; now: number },
): Promise<VenueOutcome<VenueDetailReply>> {
  if (!input.venueId) return no("not-found", NO_VENUE);
  const row = await store.get(input.venueId, new Date(input.now));
  if (!row) return no("not-found", NO_VENUE);
  const roles = (await rolesFor(accounts, input.userId)) ?? [];
  const isOwner = input.userId !== null && row.owners.includes(input.userId);
  if (!mayView(roles, row.hidden, isOwner)) return no("not-found", NO_VENUE);
  const canEdit = mayDo(roles, "edit", isOwner);
  const list = await hallList(store, row, input.now);
  return ok({ venue: profileOf(row), events: list.events, openNow: openNow(row, input.now), canEdit, undatedRunout: canEdit ? list.undated : 0 });
}

export async function myVenues(store: VenueFinderStore, accounts: AccountStore | undefined, userId: string): Promise<VenueOutcome<MyVenuesReply>> {
  const roles = await rolesFor(accounts, userId);
  if (roles === null) return ok({ venues: [], canCreate: false, createNote: NO_ACCOUNT });
  const venues = (await store.owned(userId)).map(profileOf);
  const staff = mayDo(roles, "create", false);
  const full = venues.length >= MAX_OWNED_VENUES;
  return ok({
    venues,
    canCreate: staff && !full,
    createNote: !staff ? NOT_STAFF : full ? `You already have ${MAX_OWNED_VENUES} venues listed, the most one account can have.` : null,
  });
}

export async function createVenue(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; body: VenueProfileBody },
): Promise<VenueOutcome<CreatedVenueReply>> {
  const roles = await rolesFor(accounts, input.userId);
  if (roles === null) return no("forbidden", NO_ACCOUNT);
  if (!mayDo(roles, "create", false)) return no("forbidden", NOT_STAFF);
  const checked = checkVenueProfile(input.body);
  if (!checked.ok) return no("invalid", checked.message, checked.field);
  const id = await store.create(input.userId, checked.value, MAX_OWNED_VENUES);
  if (id === "too-many") return no("refused", `You already have ${MAX_OWNED_VENUES} venues listed, the most one account can have.`);
  return ok({ id });
}

/** Reads the venue and decides whether the caller may change it: the shared first step of every change. */
async function mayChange(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  userId: string,
  venueId: string | null,
  action: "edit" | "hide" | "delete" | "post-event" | "link-account",
  now: number,
): Promise<VenueOutcome<{ name: string; hidden: boolean; venueAccountId: string | null }>> {
  if (!venueId) return no("not-found", NO_VENUE);
  const row = await store.get(venueId, new Date(now));
  if (!row) return no("not-found", NO_VENUE);
  const roles = (await rolesFor(accounts, userId)) ?? [];
  const isOwner = row.owners.includes(userId);
  // A hidden venue that isn't yours is "no such venue", as for a read.
  if (!mayView(roles, row.hidden, isOwner)) return no("not-found", NO_VENUE);
  if (!mayDo(roles, action, isOwner)) return no("forbidden", NOT_YOURS);
  return ok({ name: row.name, hidden: row.hidden, venueAccountId: row.venueId });
}

export async function updateVenue(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; body: VenueProfileBody; now: number },
): Promise<VenueOutcome<VenueChangedReply>> {
  const allowed = await mayChange(store, accounts, input.userId, input.venueId, "edit", input.now);
  if (!allowed.ok) return allowed;
  const checked = checkVenueProfile(input.body);
  if (!checked.ok) return no("invalid", checked.message, checked.field);
  if (!(await store.update(input.userId, input.venueId!, checked.value))) return no("not-found", NO_VENUE);
  return ok({ id: input.venueId!, hidden: allowed.reply.hidden });
}

export async function setVenueHidden(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; hidden: boolean; now: number },
): Promise<VenueOutcome<VenueChangedReply>> {
  const allowed = await mayChange(store, accounts, input.userId, input.venueId, "hide", input.now);
  if (!allowed.ok) return allowed;
  if (!(await store.setHidden(input.userId, input.venueId!, input.hidden))) return no("not-found", NO_VENUE);
  return ok({ id: input.venueId!, hidden: input.hidden });
}

export async function deleteVenue(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; confirm: string; now: number },
): Promise<VenueOutcome<DeletedVenueReply>> {
  const allowed = await mayChange(store, accounts, input.userId, input.venueId, "delete", input.now);
  if (!allowed.ok) return allowed;
  if (!deleteConfirmed(allowed.reply.name, input.confirm)) {
    return no("invalid", `Type the venue's name, ${allowed.reply.name}, to delete it. Nothing was deleted.`, "confirm");
  }
  if (!(await store.delete(input.userId, input.venueId!))) return no("not-found", NO_VENUE);
  return ok({ id: input.venueId!, deleted: true });
}

export async function addVenueEvent(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; body: VenueEventBody; now: number },
): Promise<VenueOutcome<AddedEventReply>> {
  const allowed = await mayChange(store, accounts, input.userId, input.venueId, "post-event", input.now);
  if (!allowed.ok) return allowed;
  const checked = checkVenueEvent(input.body, input.now);
  if (!checked.ok) return no("invalid", checked.message, checked.field);
  // A Runout event at a hall is listed by itself: at this hall it would show twice, at
  // another hall it would send players to the wrong place. One at no hall may be posted.
  if (checked.value.eventId) {
    const at = await store.eventHall(checked.value.eventId);
    if (at !== null) return no("conflict", at === allowed.reply.venueAccountId ? RUNOUT_HERE : RUNOUT_ELSEWHERE, "eventId");
  }
  const id = await store.addEvent(input.userId, input.venueId!, checked.value, new Date(input.now), MAX_UPCOMING_EVENTS);
  if (id === "no-venue") return no("not-found", NO_VENUE);
  if (id === "too-many") return no("refused", `A venue can list at most ${MAX_UPCOMING_EVENTS} upcoming events. Remove one first.`);
  return ok({ id });
}

export async function deleteVenueEvent(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; eventId: string | null; now: number },
): Promise<VenueOutcome<DeletedEventReply>> {
  const allowed = await mayChange(store, accounts, input.userId, input.venueId, "post-event", input.now);
  if (!allowed.ok) return allowed;
  if (!input.eventId || !(await store.deleteEvent(input.userId, input.venueId!, input.eventId))) {
    return no("not-found", "That event isn't on this venue's list any more.");
  }
  return ok({ id: input.eventId, deleted: true });
}

/**
 * Links a hall page to the venue account that runs the room and owns its
 * membership plans (#344), or clears the link (venueAccountId null). The link
 * belongs to the venue account (decision 0036, D-L02): linking needs the hall
 * page (its owner or an admin) and owner on that venue account (and on the one
 * it replaces, if any); clearing needs owner on the linked account (on any
 * hall page), or the hall page's owner (venue staff role or not), or an admin.
 * Linking an account that backs another hall page moves it here. 0193's
 * server_venue_profile_link asks again under locks, so a staff change at the
 * same moment is waited for and seen, and logs a clear by the hall's owner or
 * an admin to the audit log.
 */
export async function linkVenueAccount(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; venueAccountId: string | null; now: number },
): Promise<VenueOutcome<VenueAccountReply>> {
  if (!input.venueId) return no("not-found", NO_VENUE);
  const row = await store.get(input.venueId, new Date(input.now));
  if (!row) return no("not-found", NO_VENUE);
  const roles = (await rolesFor(accounts, input.userId)) ?? [];
  const isOwner = row.owners.includes(input.userId);
  const next = input.venueAccountId?.toLowerCase() ?? null;
  const current = row.venueId;
  const currentRole = current ? await store.accountRole(current, input.userId) : null;
  const nextRole = next ? (next === current ? currentRole : await store.accountRole(next, input.userId)) : null;
  // A hidden hall page that isn't yours is "no such venue", as for a read, unless
  // you own the venue account linked to it (it's yours to unlink).
  if (!mayView(roles, row.hidden, isOwner) && !(next === null && currentRole === "owner")) return no("not-found", NO_VENUE);
  const refused = linkRefusal({ mayChangeHall: mayDo(roles, "link-account", isOwner), ownsHall: isOwner, current, currentRole, next, nextRole });
  if (refused === "hall") return no("forbidden", NOT_YOURS);
  if (refused === "account") return no("forbidden", NOT_ACCOUNT_OWNER, "venueAccountId");
  if (refused === "held") return no("forbidden", LINK_HELD);
  const status = await store.link(input.userId, input.venueId, next);
  switch (status) {
    case "linked":
    case "unlinked":
      return ok({ id: input.venueId, venueAccountId: next });
    case "no-profile":
      return no("not-found", NO_VENUE);
    case "no-venue":
      return no("not-found", NO_VENUE_ACCOUNT, "venueAccountId");
    case "not-owner":
      return no("forbidden", NOT_ACCOUNT_OWNER, "venueAccountId");
    case "held":
      return no("forbidden", LINK_HELD);
  }
}

/**
 * The admin recovery for a hall page's link (decision 0036, D-L02): a Runout
 * admin clears the link on any hall page, hidden ones included, whoever set
 * it (DELETE /api/v1/admin/venue-profiles/:id/account). Admin only, checked
 * here and again in 0193's server_venue_profile_link, which writes the clear
 * to the audit log ('venue.profile_unlinked', by 'admin').
 */
export async function adminUnlinkVenueAccount(
  store: VenueFinderStore,
  accounts: AccountStore | undefined,
  input: { userId: string; venueId: string | null; now: number },
): Promise<VenueOutcome<VenueAccountReply>> {
  const roles = await rolesFor(accounts, input.userId);
  if (roles === null) return no("forbidden", NO_ACCOUNT);
  if (!isAdmin(roles)) return no("forbidden", NOT_ADMIN);
  if (!input.venueId) return no("not-found", NO_VENUE);
  const row = await store.get(input.venueId, new Date(input.now));
  if (!row) return no("not-found", NO_VENUE);
  const status = await store.link(input.userId, input.venueId, null);
  if (status === "unlinked") return ok({ id: input.venueId, venueAccountId: null });
  if (status === "no-profile") return no("not-found", NO_VENUE);
  // Only if the admin role went away between the check above and the function's.
  return no("forbidden", NOT_ADMIN);
}
