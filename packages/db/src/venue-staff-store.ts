// Venue staff reads (migration 0102): the caller's venues, a venue's staff
// and its open invites, and an invite as the accept screen shows it. Each is
// one short transaction through one of 0102's server_* functions, which
// check the caller's venue role themselves (a caller with no right raises
// insufficient_privilege, 42501). Every parameter is cast, since the deployed
// driver sends them all as text. The writes are in store.ts's venue writer,
// under the venue's lock. Kept in its own file so other areas' store changes
// don't touch it.

import type { Sql } from "./store.ts";

/** Runs `fn` in one guarded transaction (the store's limits; outages become StoreUnavailable). */
export type Run = <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;

export type MyVenueRow = { venueId: string; name: string; role: string };
export type StaffRow = { userId: string; role: string; displayName: string | null; email: string | null; joinedAt: string };
export type InviteRow = { id: string; role: string; email: string | null; createdAt: string; expiresAt: string };
export type InvitePeekRow = {
  venueName: string;
  role: string;
  acceptedAt: Date | null;
  expiresAt: Date;
  byEmail: boolean;
  emailMatches: boolean;
  alreadyStaff: boolean;
};

export interface VenueStaffStore {
  /** The venues the caller is on the staff of, by name, with their role at each. */
  myVenues(userId: string): Promise<MyVenueRow[]>;
  /** A venue's staff (any member may read). Emails come only for an owner. Throws 42501 for anyone not on the staff. */
  staff(venueId: string, userId: string): Promise<StaffRow[]>;
  /** A venue's unused invites, newest first (owner only; 42501 otherwise). */
  invites(venueId: string, userId: string): Promise<InviteRow[]>;
  /** An invite by its token's hash, read without a lock; null when no invite has that hash. */
  peekInvite(tokenHash: string, userId: string): Promise<InvitePeekRow | null>;
  /**
   * An owner deletes a venue account that keeps nothing (0246, decision 0053), under the venue's
   * lock: no-venue (none, or the caller isn't on its staff), not-owner, or has-records (memberships,
   * rated results or table sessions).
   */
  deleteVenue(venueId: string, userId: string): Promise<"deleted" | "no-venue" | "not-owner" | "has-records">;
}

const MY_VENUES = "select venue_id::text as venue_id, name, role from public.server_my_venues($1::uuid)";
const STAFF = `
  select user_id::text as user_id, role, display_name, email, joined_at
    from public.server_venue_staff_list($1::uuid, $2::uuid)`;
const INVITES = `
  select id::text as id, role, email, created_at, expires_at
    from public.server_venue_invite_list($1::uuid, $2::uuid)`;
const PEEK = `
  select venue_name, role, accepted_at, expires_at, by_email, email_matches, already_staff
    from public.server_invite_peek($1::text, $2::uuid)`;
/** The acting user for 0102's audit triggers, for this transaction only. */
const SET_ACTOR = "select pg_catalog.set_config('runout.actor', $1::text, true) as actor";

const iso = (x: Date | string): string => new Date(x).toISOString();
const dateOrNull = (x: Date | string | null): Date | null => (x === null || x === undefined ? null : new Date(x));

/** Names the verified caller as the actor 0102's triggers write to the audit log, until the transaction ends. */
export async function setActor(sql: Sql, userId: string): Promise<void> {
  await sql.query(SET_ACTOR, [userId]);
}

export function venueStaffStore(run: Run): VenueStaffStore {
  return {
    myVenues(userId) {
      return run(async (sql) => {
        const { rows } = await sql.query<{ venue_id: string; name: string; role: string }>(MY_VENUES, [userId]);
        return rows.map((r) => ({ venueId: r.venue_id, name: r.name, role: r.role }));
      });
    },
    staff(venueId, userId) {
      return run(async (sql) => {
        const { rows } = await sql.query<{ user_id: string; role: string; display_name: string | null; email: string | null; joined_at: Date | string }>(STAFF, [
          venueId,
          userId,
        ]);
        return rows.map((r) => ({ userId: r.user_id, role: r.role, displayName: r.display_name ?? null, email: r.email ?? null, joinedAt: iso(r.joined_at) }));
      });
    },
    invites(venueId, userId) {
      return run(async (sql) => {
        const { rows } = await sql.query<{ id: string; role: string; email: string | null; created_at: Date | string; expires_at: Date | string }>(INVITES, [
          venueId,
          userId,
        ]);
        return rows.map((r) => ({ id: r.id, role: r.role, email: r.email ?? null, createdAt: iso(r.created_at), expiresAt: iso(r.expires_at) }));
      });
    },
    deleteVenue(venueId, userId) {
      return run(async (sql) => {
        const { rows } = await sql.query<{ r: string }>("select public.server_venue_account_delete($1::uuid, $2::uuid) as r", [userId, venueId]);
        const r = rows[0]?.r;
        return r === "deleted" || r === "not-owner" || r === "has-records" ? r : "no-venue";
      });
    },
    peekInvite(tokenHash, userId) {
      return run(async (sql) => {
        const { rows } = await sql.query<{
          venue_name: string;
          role: string;
          accepted_at: Date | string | null;
          expires_at: Date | string;
          by_email: boolean;
          email_matches: boolean;
          already_staff: boolean;
        }>(PEEK, [tokenHash, userId]);
        const r = rows[0];
        if (!r) return null;
        return {
          venueName: r.venue_name,
          role: r.role,
          acceptedAt: dateOrNull(r.accepted_at),
          expiresAt: new Date(r.expires_at),
          byEmail: r.by_email === true,
          emailMatches: r.email_matches === true,
          alreadyStaff: r.already_staff === true,
        };
      });
    },
  };
}
