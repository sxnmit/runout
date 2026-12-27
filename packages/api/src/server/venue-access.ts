// Venue access through the server (logic migration slice 5): making a venue,
// changing its settings, inviting staff, cancelling an invite, accepting one,
// changing a member's role and removing a member. The caller is a verified
// user id (staff-token.ts); what they may do is the role-by-action table in
// @runout/domain/venue-access, asked once before the venue is locked (so a
// caller with no right never waits on, or holds up, the lock) and again under
// the lock (so a role changed meanwhile counts). Every change at one venue
// takes the venue's row lock first (keep_an_owner waits for it), so two
// owners demoting each other, or an invite accepted by many at once, are
// judged one after the other. No HTTP here (venue-handle.ts) and no SQL
// (packages/db/src/store.ts).

import { createHash, randomBytes } from "node:crypto";
import {
  ALREADY_ON_STAFF,
  checkInviteEmail,
  currencyRefusal,
  checkVenueSettings,
  INVITE_REFUSALS,
  inviteExpiry,
  inviteRefusal,
  isVenueRole,
  LAST_OWNER,
  lastOwnerRefusal,
  normalizeSettings,
  NOT_STAFF,
  refusal,
  SETTINGS_MESSAGES,
  VENUE_DEFAULTS,
  type InviteToken,
  type VenueAction,
  type VenueRole,
  type VenueSettings,
} from "@runout/domain/venue-access";
import type { LockedVenue, Store, VenueRow, VenueWriter } from "@runout/db/server";
import { VENUE_DELETE_WORDS, isVenueDeleteConfirmation } from "@runout/domain/venue-close";
import type {
  AcceptInviteReply,
  CreateVenueReply,
  DeleteVenueReply,
  InviteReply,
  MyVenuesReply,
  PeekInviteReply,
  StaffListReply,
  StaffRoleReply,
  VenueReply,
  VenueSettingsBody,
} from "../contract.ts";
import { codeOf } from "./http.ts";

/** A refusal, with the field it is about when there is one. */
export type VenueRefusal = { ok: false; code: "forbidden" | "not-found" | "refused" | "invalid" | "not-signed-in"; message: string; field?: string };
export type VenueOutcome<T> = { ok: true; reply: T } | VenueRefusal;

const forbidden = (message: string): VenueRefusal => ({ ok: false, code: "forbidden", message });
const NO_SUCH_MEMBER = "There is no such member of this venue's staff.";
const NO_SUCH_INVITE = "There is no such invite for this venue.";
/** A token that passed but names a user the database no longer has (deleted since it was issued). */
const GONE = "Sign in again to do this.";

/** Postgres's codes the guards below turn into plain answers. */
const RAISED = "P0001"; // a trigger's `raise exception`: keep_an_owner, check_venue, keep_open_currency
const NO_SUCH_USER = "23503"; // a foreign key: the user is not in auth.users
const DUPLICATE = "23505"; // a unique key: the caller is on the venue's staff already
const NO_RIGHT = "42501"; // a server function's own role check: the caller is not on the venue's staff

/** The message of a database error, to tell check_venue's time zone refusal from the currency triggers'. */
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : "");

/** An invite's token, made here and shown once: 32 random bytes, base64url (43 characters). */
export const newInviteToken = (): string => randomBytes(32).toString("base64url");

/** What is stored for a token: its SHA-256 in hex, exactly as create_invite and accept_invite compute it, so either path accepts the other's invites. */
export const hashInviteToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

const replyOf = (v: VenueRow): VenueReply => ({ ...v });
const settingsOf = (v: VenueRow): VenueSettings => {
  const { id, ...settings } = v;
  void id;
  return settings;
};

/**
 * A change at one venue, allowed for `action`: refused before the lock from
 * the caller's role read without one, and again under the lock. A malformed
 * venue id (null) and a venue that does not exist get NOT_STAFF, the same as
 * a venue the caller is not on, so nobody learns which venues exist.
 */
async function atVenue<T>(
  store: Store,
  venueId: string | null,
  userId: string,
  action: VenueAction,
  fn: (locked: LockedVenue, write: VenueWriter) => Promise<VenueOutcome<T>>,
): Promise<VenueOutcome<T>> {
  if (venueId === null) return forbidden(NOT_STAFF);
  const refused = (role: string | null) => {
    const message = refusal(isVenueRole(role) ? role : null, action);
    return message === null ? undefined : forbidden(message);
  };
  const outcome = await store.withVenueLocked<VenueOutcome<T>>(venueId, userId, refused, async (locked, write) => refused(locked.role) ?? fn(locked, write));
  return outcome ?? forbidden(NOT_STAFF);
}

/** A new venue with the caller as its owner (create_venue). Its settings other than the name and time zone take their defaults. */
export async function createVenue(store: Store, input: { userId: string; name: string; timezone: string }): Promise<VenueOutcome<CreateVenueReply>> {
  const settings: VenueSettings = { ...VENUE_DEFAULTS, name: input.name, timezone: input.timezone };
  const problem = checkVenueSettings(settings)[0];
  if (problem) return { ok: false, code: "invalid", message: problem.message, field: problem.field };
  const clean = normalizeSettings(settings);
  try {
    const venue = await store.createVenue({ name: clean.name, timezone: clean.timezone, userId: input.userId });
    return { ok: true, reply: { venue: replyOf(venue), role: "owner" } };
  } catch (e) {
    // check_venue knows the database's own list of time zones; it is the last word.
    if (codeOf(e) === RAISED) return { ok: false, code: "invalid", message: SETTINGS_MESSAGES.timezone, field: "timezone" };
    if (codeOf(e) === NO_SUCH_USER) return { ok: false, code: "not-signed-in", message: GONE };
    throw e;
  }
}

const PEAK = new Set(["peakStartHour", "peakEndHour"]);

/**
 * Changes any of a venue's settings (owner or manager). The result is checked
 * whole, but only the fields sent are judged, so a venue made before a
 * check existed can still change its other settings. A new currency needs no
 * rates and nothing open, as check_venue and keep_open_currency require
 * (both triggers still run).
 */
export async function changeSettings(
  store: Store,
  input: { venueId: string | null; userId: string; patch: VenueSettingsBody },
): Promise<VenueOutcome<VenueReply>> {
  const sent = new Set(Object.keys(input.patch));
  const judged = (field: string) => sent.has(field) || (PEAK.has(field) && [...PEAK].some((f) => sent.has(f)));
  // Set once a currency change passed the check: a trigger can still refuse it if an old-path
  // rate or session was added meanwhile (a rate or session insert doesn't wait on the venue's lock).
  let currencyChange: { from: string; to: string } | null = null;
  try {
    return await atVenue(store, input.venueId, input.userId, "change-settings", async ({ venue }, write) => {
      const current = settingsOf(venue);
      const merged: VenueSettings = { ...current, ...input.patch };
      const problem = checkVenueSettings(merged).find((p) => judged(p.field));
      if (problem) return { ok: false, code: "invalid", message: problem.message, field: problem.field };
      const clean = normalizeSettings(merged);
      if (!sent.has("name")) clean.name = current.name;
      if (clean.currency !== current.currency) {
        const use = await write.currencyUse();
        const refused = currencyRefusal(current.currency, clean.currency, use.rates, use.open);
        if (refused) return { ok: false, code: "refused", message: refused, field: "currency" };
        currencyChange = { from: current.currency, to: clean.currency };
      }
      return { ok: true, reply: replyOf(await write.putSettings(clean)) };
    });
  } catch (e) {
    if (codeOf(e) === RAISED) {
      // check_venue's time zone refusal starts "Unknown time zone"; its rates refusal and
      // keep_open_currency's are about the currency, and only come with a currency change.
      const change = currencyChange as { from: string; to: string } | null;
      if (change && !/time zone/i.test(messageOf(e))) {
        const open = /sessions or tabs open/i.test(messageOf(e));
        const message = currencyRefusal(change.from, change.to, !open, open) ?? messageOf(e);
        return { ok: false, code: "refused", message, field: "currency" };
      }
      return { ok: false, code: "invalid", message: SETTINGS_MESSAGES.timezone, field: "timezone" };
    }
    throw e;
  }
}

/**
 * An invite to join with `role` (owner only). The token is made here,
 * answered once, and only its hash is stored. With `email`, only a sign-in
 * with that address can accept it, an older open invite to the address is
 * replaced, and someone already on the staff with that address is refused.
 */
export async function invite(
  store: Store,
  input: { venueId: string | null; userId: string; role: VenueRole; now: number; email?: string },
): Promise<VenueOutcome<InviteReply>> {
  let email: string | null = null;
  if (input.email !== undefined) {
    const checked = checkInviteEmail(input.email);
    if (!checked.ok) return { ok: false, code: "invalid", message: checked.message, field: "email" };
    email = checked.email;
  }
  return atVenue(store, input.venueId, input.userId, "invite", async (_locked, write) => {
    const token = newInviteToken();
    const expiresAt = new Date(inviteExpiry(input.now));
    const tokenHash = hashInviteToken(token);
    let inviteId: string;
    if (email === null) inviteId = await write.addInvite({ role: input.role, tokenHash, createdBy: input.userId, expiresAt });
    else {
      const made = await write.addEmailInvite({ role: input.role, email, tokenHash, createdBy: input.userId, expiresAt });
      if (made === null) return { ok: false, code: "refused", message: ALREADY_ON_STAFF, field: "email" };
      inviteId = made;
    }
    return { ok: true, reply: { inviteId, token, role: input.role, expiresAt: expiresAt.toISOString(), email } };
  });
}

/** Cancels one of the venue's invites (owner only), used or not, as invites_delete allows. */
export async function cancelInvite(store: Store, input: { venueId: string | null; userId: string; inviteId: string | null }): Promise<VenueOutcome<null>> {
  return atVenue(store, input.venueId, input.userId, "cancel-invite", async (_locked, write) => {
    if (input.inviteId === null || !(await write.cancelInvite(input.inviteId))) return { ok: false, code: "not-found", message: NO_SUCH_INVITE, field: "inviteId" };
    return { ok: true, reply: null };
  });
}

/**
 * Joins the venue with the invite's role and uses the invite up
 * (accept_invite). Anyone signed in may, as before: an invite is a link,
 * not tied to an address. Refused, in accept_invite's words, when the link
 * is not valid, already used, expired, or the caller is already on the
 * staff (the invite then stays unused).
 */
export async function acceptInvite(
  store: Store,
  input: { userId: string; token: InviteToken | null; now: number },
): Promise<VenueOutcome<AcceptInviteReply>> {
  const refuse = (why: keyof typeof INVITE_REFUSALS): VenueRefusal => ({ ok: false, code: "refused", message: INVITE_REFUSALS[why] });
  if (input.token === null) return refuse("not-valid");
  try {
    return await store.withInviteLocked<VenueOutcome<AcceptInviteReply>>(hashInviteToken(input.token), input.userId, async (found, write) => {
      const why = inviteRefusal(
        found && { acceptedAt: found.acceptedAt?.getTime() ?? null, expiresAt: found.expiresAt.getTime() },
        found?.alreadyStaff ?? false,
        input.now,
        found?.emailMatches ?? true,
      );
      if (why) return refuse(why);
      if (!found || !isVenueRole(found.role)) throw new Error("an invite has a role the server does not know");
      // False: an old-path accept_invite added them at the same moment; the invite stays unused.
      if (!(await write.accept(new Date(input.now)))) return refuse("already-staff");
      return { ok: true, reply: { venueId: found.venueId, role: found.role } };
    });
  } catch (e) {
    if (codeOf(e) === NO_SUCH_USER) return { ok: false, code: "not-signed-in", message: GONE };
    if (codeOf(e) === DUPLICATE) return refuse("already-staff");
    throw e;
  }
}

/**
 * Changes a member's role (owner only), or removes them (`role` null). The
 * last owner can't be demoted or removed: checked here, under the venue's
 * lock, and by the keep_an_owner trigger as the database's guard. An owner
 * may change their own role or remove themselves while another owner stays.
 */
export async function changeMember(
  store: Store,
  input: { venueId: string | null; userId: string; memberId: string | null; role: VenueRole | null },
): Promise<VenueOutcome<StaffRoleReply | null>> {
  const action: VenueAction = input.role === null ? "remove-staff" : "change-role";
  try {
    return await atVenue(store, input.venueId, input.userId, action, async (_locked, write) => {
      const notFound: VenueRefusal = { ok: false, code: "not-found", message: NO_SUCH_MEMBER, field: "userId" };
      if (input.memberId === null) return notFound;
      const current = await write.memberRole(input.memberId);
      if (!isVenueRole(current)) return notFound;
      const last = lastOwnerRefusal(current, input.role, current === "owner" ? await write.owners() : 0);
      if (last) return { ok: false, code: "refused", message: last };
      if (input.role === null) {
        if (!(await write.remove(input.memberId))) return notFound;
        return { ok: true, reply: null };
      }
      if (current !== input.role && !(await write.setRole(input.memberId, input.role))) return notFound;
      return { ok: true, reply: { userId: input.memberId, role: input.role } };
    });
  } catch (e) {
    // keep_an_owner refused: the rule above should always have answered first.
    if (codeOf(e) === RAISED) return { ok: false, code: "refused", message: LAST_OWNER };
    throw e;
  }
}

/**
 * Deletes a venue account (owner only, decision 0053), once its name is typed, and only while it
 * keeps nothing a delete would lose (0246's server_venue_account_delete decides, under the venue's
 * lock). The caller's role is read first, so anyone not on its staff (or a venue that doesn't exist)
 * gets NOT_STAFF and learns nothing, and a wrong name changes nothing.
 */
export async function deleteVenueAccount(
  store: Store,
  input: { venueId: string | null; userId: string; confirm: string },
): Promise<VenueOutcome<DeleteVenueReply> | null> {
  const reads = staffReads(store);
  if (!reads) return null;
  if (input.venueId === null) return forbidden(NOT_STAFF);
  const mine = (await reads.myVenues(input.userId)).find((v) => v.venueId === input.venueId);
  if (!mine) return forbidden(NOT_STAFF);
  if (mine.role !== "owner") return forbidden(VENUE_DELETE_WORDS.notOwner);
  if (!isVenueDeleteConfirmation(input.confirm, mine.name)) return { ok: false, code: "invalid", message: VENUE_DELETE_WORDS.mismatch, field: "confirm" };
  const result = await reads.deleteVenue(input.venueId, input.userId);
  if (result === "no-venue") return forbidden(NOT_STAFF);
  if (result === "not-owner") return forbidden(VENUE_DELETE_WORDS.notOwner);
  if (result === "has-records") return { ok: false, code: "refused", message: VENUE_DELETE_WORDS.hasRecords };
  return { ok: true, reply: { venueId: input.venueId, deleted: true } };
}

// ---------------------------------------------------------------------------
// Reads for the staff screens (0102). No lock: each is one read through a
// function that checks the caller's venue role itself.
// ---------------------------------------------------------------------------

/** The store's venue staff reads, or null on a store that has none (an old database): the route answers use-legacy. */
const staffReads = (store: Store) => store.venueStaff ?? null;

/** The caller's venues and their role at each. */
export async function myVenues(store: Store, input: { userId: string }): Promise<VenueOutcome<MyVenuesReply> | null> {
  const reads = staffReads(store);
  if (!reads) return null;
  const rows = await reads.myVenues(input.userId);
  return { ok: true, reply: { venues: rows.filter((r) => isVenueRole(r.role)).map((r) => ({ venueId: r.venueId, name: r.name, role: r.role as VenueRole })) } };
}

/**
 * A venue's staff for any member, owners first, and its open invites for an
 * owner. Anyone not on the staff (or a venue that doesn't exist, or a
 * malformed id) gets NOT_STAFF, so nobody learns which venues exist.
 */
export async function staffList(store: Store, input: { venueId: string | null; userId: string; now: number }): Promise<VenueOutcome<StaffListReply> | null> {
  const reads = staffReads(store);
  if (!reads) return null;
  if (input.venueId === null) return forbidden(NOT_STAFF);
  const venueId = input.venueId;
  try {
    const rows = await reads.staff(venueId, input.userId);
    const mine = rows.find((r) => r.userId === input.userId);
    if (!mine || !isVenueRole(mine.role)) return forbidden(NOT_STAFF);
    const role = mine.role;
    const staff = rows
      .filter((r) => isVenueRole(r.role))
      .map((r) => ({ userId: r.userId, role: r.role as VenueRole, displayName: r.displayName, email: role === "owner" ? r.email : null, joinedAt: r.joinedAt, you: r.userId === input.userId }));
    const invites =
      role === "owner"
        ? (await reads.invites(venueId, input.userId))
            .filter((i) => isVenueRole(i.role))
            .map((i) => ({
              inviteId: i.id,
              role: i.role as VenueRole,
              email: i.email,
              createdAt: i.createdAt,
              expiresAt: i.expiresAt,
              expired: Date.parse(i.expiresAt) <= input.now,
            }))
        : [];
    return { ok: true, reply: { venueId, role, staff, invites } };
  } catch (e) {
    // Demoted or removed between the two reads, or never on the staff: the function said no.
    if (codeOf(e) === NO_RIGHT) return forbidden(NOT_STAFF);
    throw e;
  }
}

/**
 * What an invite link is for, before accepting: the venue's name and role,
 * and whether the caller could accept it now, in accept's words. A token
 * that names no invite answers the same as a malformed one.
 */
export async function peekInvite(store: Store, input: { userId: string; token: InviteToken | null; now: number }): Promise<VenueOutcome<PeekInviteReply> | null> {
  const reads = staffReads(store);
  if (!reads) return null;
  const notValid: PeekInviteReply = { state: "not-valid", message: INVITE_REFUSALS["not-valid"] };
  if (input.token === null) return { ok: true, reply: notValid };
  const found = await reads.peekInvite(hashInviteToken(input.token), input.userId);
  if (!found || !isVenueRole(found.role)) return { ok: true, reply: notValid };
  const why = inviteRefusal(
    { acceptedAt: found.acceptedAt?.getTime() ?? null, expiresAt: found.expiresAt.getTime() },
    found.alreadyStaff,
    input.now,
    found.emailMatches,
  );
  const state = why ?? "open";
  if (state === "not-valid") return { ok: true, reply: notValid };
  return { ok: true, reply: { state, venueName: found.venueName, role: found.role, message: why ? INVITE_REFUSALS[why] : null } };
}
