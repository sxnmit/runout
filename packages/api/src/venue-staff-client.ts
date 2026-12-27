// A typed client for the venue staff routes (contract.ts, venue section): the
// caller's venues, a venue's staff and invites, inviting by email, accepting,
// changing a role and removing someone. Browser-safe: it imports only types
// and account-client's fetch wrapper. Every call takes the signed-in user's
// Supabase access token and never throws.

import type { VenueRole } from "@runout/domain/venue-access";
import { call, type AccountClientOptions } from "./account-client.ts";
import type { AcceptInviteReply, CreateVenueReply, DeleteVenueReply, InviteReply, MyVenuesReply, PeekInviteReply, StaffListReply, StaffRoleReply } from "./contract.ts";

const venuePath = (venueId: string) => `/api/v1/venues/${encodeURIComponent(venueId)}`;

export const venueStaffClient = (token: string, opts: AccountClientOptions = {}) => ({
  myVenues: () => call<MyVenuesReply>(token, "GET", "/api/v1/venues", undefined, opts),
  createVenue: (name: string, timezone: string) => call<CreateVenueReply>(token, "POST", "/api/v1/venues", { name, timezone }, opts),
  /** Deletes a venue account that keeps nothing (owner only, decision 0053); `confirm` is its name as typed. */
  deleteVenue: (venueId: string, confirm: string) => call<DeleteVenueReply>(token, "DELETE", venuePath(venueId), { confirm }, opts),
  staff: (venueId: string) => call<StaffListReply>(token, "GET", `${venuePath(venueId)}/staff`, undefined, opts),
  invite: (venueId: string, email: string, role: VenueRole) => call<InviteReply>(token, "POST", `${venuePath(venueId)}/invites`, { role, email }, opts),
  cancelInvite: (venueId: string, inviteId: string) => call<null>(token, "DELETE", `${venuePath(venueId)}/invites/${encodeURIComponent(inviteId)}`, undefined, opts),
  setRole: (venueId: string, userId: string, role: VenueRole) => call<StaffRoleReply>(token, "PATCH", `${venuePath(venueId)}/staff/${encodeURIComponent(userId)}`, { role }, opts),
  remove: (venueId: string, userId: string) => call<null>(token, "DELETE", `${venuePath(venueId)}/staff/${encodeURIComponent(userId)}`, undefined, opts),
  peek: (inviteToken: string) => call<PeekInviteReply>(token, "POST", "/api/v1/invites/peek", { token: inviteToken }, opts),
  accept: (inviteToken: string) => call<AcceptInviteReply>(token, "POST", "/api/v1/invites/accept", { token: inviteToken }, opts),
});

export type VenueStaffClient = ReturnType<typeof venueStaffClient>;
