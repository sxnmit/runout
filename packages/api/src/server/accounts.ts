// Accounts through the server: the use cases behind /api/v1/account and
// /api/v1/admin. The caller is a user id verified from their Supabase token
// (staff-token.ts). What they may do is @runout/domain/accounts' table, asked
// here before any write; migration 0100's functions ask again as a bug guard.
// No HTTP here (account-handle.ts) and no SQL (packages/db/src/accounts-store.ts).

import {
  auditCutoff,
  can,
  checkConsentChange,
  checkConsentVersion,
  checkDeletion,
  checkDisplayName,
  checkRoleChange,
  consentAtSignup,
  CONSENT_KINDS,
  CURRENT_VERSIONS,
  hasCurrentConsent,
  isConsentKind,
  isDeleteConfirmation,
  isGrantableRole,
  latestConsents,
  rolesOf,
  DELETE_CONFIRMATION,
  type ConsentKind,
  type ConsentRecord,
  type Role,
} from "@runout/domain/accounts";
import { isSignupCode } from "@runout/domain/signup";
import { ADMIN_LINK_GONE, CLAIM_TAKEN, CLAIM_WRONG, normalizeClaimCode } from "@runout/domain/claims";
import { claimCodeHash } from "./claim-codes.ts";
import { lastOwnerDeleteMessage, type DeletionCheck } from "@runout/domain/venue-close";
import type { AccountRow, AccountStore } from "@runout/db/server";
import type { RatingHistorySource, VenueLinksSource } from "./account-export.ts";
import type {
  AccountReply,
  AdminUnlinkReply,
  AuditReply,
  ClaimPlayerReply,
  ConsentState,
  FindAccountsReply,
  CreateAccountBody,
  DeleteAccountReply,
  GetAccountReply,
  LinkPlayerReply,
  PurgeReply,
  RoleReply,
} from "../account-contract.ts";
import { FIND_MAX, FIND_MIN } from "../account-contract.ts";
import type { ErrorCode } from "../contract.ts";

export type AccountOutcome<T> = { ok: true; reply: T } | { ok: false; code: ErrorCode; message: string; field?: string; retryAfter?: number };

const ok = <T>(reply: T): AccountOutcome<T> => ({ ok: true, reply });
const no = (code: ErrorCode, message: string, field?: string): AccountOutcome<never> => ({ ok: false, code, message, ...(field ? { field } : {}) });

/** The answer when the caller has no account yet (signed in, profile not made). */
export const NO_ACCOUNT = "Finish making your account first.";
/** A token that passed but whose user Supabase no longer has (deleted since it was issued). */
export const GONE = "Sign in again to do this.";
const NOT_ADMIN = "Only an admin can do this.";

const recordsOf = (row: AccountRow): ConsentRecord[] =>
  row.consents.filter((c) => isConsentKind(c.kind)).map((c) => ({ kind: c.kind as ConsentKind, version: c.version, granted: c.granted, at: c.at }));

/** The account as the client sees it: roles from the table, the newest consent of each kind. */
export function accountReply(row: AccountRow): AccountReply {
  const records = recordsOf(row);
  const latest = latestConsents(records);
  const consents: ConsentState[] = CONSENT_KINDS.flatMap((kind) => {
    const c = latest[kind];
    return c ? [{ ...c, current: c.version === CURRENT_VERSIONS[kind] }] : [];
  });
  return {
    userId: row.userId,
    displayName: row.displayName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    roles: rolesOf(row.roles),
    players: row.players,
    consents,
    needsConsent: !hasCurrentConsent(records),
    versions: { ...CURRENT_VERSIONS },
  };
}

const rolesFrom = (row: AccountRow | null): Role[] => (row ? rolesOf(row.roles) : []);

/** The account (or none yet) and the current versions, which a form with no account reads to show and send back. */
const answer = (row: AccountRow | null): GetAccountReply => ({ account: row ? accountReply(row) : null, versions: { ...CURRENT_VERSIONS } });

export async function getAccount(store: AccountStore, userId: string): Promise<AccountOutcome<GetAccountReply>> {
  return ok(answer(await store.get(userId)));
}

export async function createAccount(store: AccountStore, input: { userId: string; body: CreateAccountBody }): Promise<AccountOutcome<GetAccountReply>> {
  const name = checkDisplayName(input.body.displayName);
  if (!name.ok) return no("invalid", name.message, "displayName");
  // Each yes must name the version the form showed and it must still be current: refused before any write.
  const consent = consentAtSignup(input.body.consents, input.body.versions ?? {});
  if (!consent.ok) return no(consent.code, consent.message, consent.path);
  const made = await store.create(input.userId, name.name, consent.records);
  if (made === "no-user") return no("not-signed-in", GONE);
  // A second POST (a double tap, another tab) changes nothing and answers the account as it is.
  return ok(answer(await store.get(input.userId)));
}

/** Runs `fn` for a caller who has an account and is allowed `action`. */
async function withAccount<T>(
  store: AccountStore,
  userId: string,
  action: Parameters<typeof can>[1],
  fn: (row: AccountRow) => Promise<AccountOutcome<T>>,
): Promise<AccountOutcome<T>> {
  const row = await store.get(userId);
  if (!row) return no("not-found", NO_ACCOUNT, "account");
  if (!can(rolesFrom(row), action)) return no("forbidden", NOT_ADMIN);
  return fn(row);
}

export function updateAccount(store: AccountStore, input: { userId: string; displayName: string }): Promise<AccountOutcome<GetAccountReply>> {
  return withAccount(store, input.userId, "edit-own-profile", async () => {
    const name = checkDisplayName(input.displayName);
    if (!name.ok) return no("invalid", name.message, "displayName");
    if (!(await store.update(input.userId, name.name))) return no("not-found", NO_ACCOUNT, "account");
    return ok(answer(await store.get(input.userId)));
  });
}

/**
 * Records one consent. A yes records the version the person was shown (`version`, from the reply's
 * `versions`), and only while it is the current one: an older one (a new version deployed while
 * the card was up) is refused as a conflict with nothing written, and the app reads the account
 * again to show the new version. The server never stamps a version the person didn't send.
 */
export function changeConsent(
  store: AccountStore,
  input: { userId: string; kind: string | null; granted: boolean; version?: string | null },
): Promise<AccountOutcome<GetAccountReply>> {
  return withAccount(store, input.userId, "change-own-consent", async () => {
    if (!isConsentKind(input.kind)) return no("not-found", "There is no such consent. The kinds are terms, privacy and marketing.", "kind");
    const allowed = checkConsentChange(input.kind, input.granted);
    if (!allowed.ok) return no("refused", allowed.message, "granted");
    const shown = checkConsentVersion(input.kind, input.granted, input.version);
    if (!shown.ok) return no(shown.code, shown.message, "version");
    if (!(await store.consent(input.userId, input.kind, shown.version, input.granted))) return no("not-found", NO_ACCOUNT, "account");
    return ok(answer(await store.get(input.userId)));
  });
}

const NO_SUCH_SIGNUP = "That link doesn't match a sign-up for that event. Open the private link from your sign-up on the phone you signed up with.";

export function linkPlayer(store: AccountStore, input: { userId: string; eventId: string; code: string }): Promise<AccountOutcome<LinkPlayerReply>> {
  return withAccount(store, input.userId, "link-own-player", async () => {
    // A malformed code matches nothing: answered without a lookup, the same as a wrong one.
    if (!isSignupCode(input.code)) return no("not-found", NO_SUCH_SIGNUP, "code");
    const linked = await store.linkPlayer(input.userId, input.eventId, input.code);
    switch (linked.status) {
      case "linked":
      case "already":
        return ok({ playerId: linked.playerId, name: linked.name, already: linked.status === "already" });
      case "taken":
        return no("refused", "That player is already linked to another account. Ask the event's director if this is you.", "code");
      case "no-account":
        return no("not-found", NO_ACCOUNT, "account");
      case "not-found":
        return no("not-found", NO_SUCH_SIGNUP, "code");
    }
  });
}

/**
 * Links a walk-in's player record with the one-time code its event's director
 * showed the caller (decision 0046). The code is the only proof: nothing is
 * matched by name, phone or email. A code that can't be one is answered as a
 * wrong one, without a lookup. The route counts every try first.
 */
export function claimPlayer(store: AccountStore, input: { userId: string; code: string }): Promise<AccountOutcome<ClaimPlayerReply>> {
  return withAccount(store, input.userId, "link-own-player", async () => {
    const code = normalizeClaimCode(input.code);
    if (!code) return no("not-found", CLAIM_WRONG, "code");
    const claimed = await store.claimPlayer(input.userId, claimCodeHash(code));
    switch (claimed.status) {
      case "linked":
      case "already":
        return ok({ playerId: claimed.playerId, name: claimed.name, already: claimed.status === "already" });
      case "taken":
        return no("refused", CLAIM_TAKEN, "code");
      case "no-account":
        return no("not-found", NO_ACCOUNT, "account");
      case "not-found":
        return no("not-found", CLAIM_WRONG, "code");
    }
  });
}

/** An admin removes one account's link to one player record (a wrong claim, or any link). Audited by the database. */
export function adminUnlinkPlayer(
  store: AccountStore,
  input: { userId: string; targetId: string | null; playerId: string | null },
): Promise<AccountOutcome<AdminUnlinkReply>> {
  // Admins only (grant-roles is the admin-only action); the database checks account_is_admin again.
  return withAccount(store, input.userId, "grant-roles", async () => {
    if (!input.targetId || !input.playerId) return no("not-found", ADMIN_LINK_GONE, "playerId");
    const removed = await store.adminUnlinkPlayer(input.userId, input.targetId, input.playerId);
    if (removed === "not-admin") return no("forbidden", NOT_ADMIN);
    if (removed === "not-linked") return no("not-found", ADMIN_LINK_GONE, "playerId");
    return ok({ removed: true });
  });
}

export function unlinkPlayer(store: AccountStore, input: { userId: string; playerId: string | null }): Promise<AccountOutcome<GetAccountReply>> {
  return withAccount(store, input.userId, "link-own-player", async () => {
    const notLinked = no("not-found", "That player isn't linked to your account.", "playerId");
    if (!input.playerId || !(await store.unlinkPlayer(input.userId, input.playerId))) return notLinked;
    return ok(answer(await store.get(input.userId)));
  });
}

/**
 * Everything Runout keeps about the caller. Works before the profile is made too (the sign-in alone is data).
 * The database answers the rows (migration 0231); `ratingHistory` adds the ratings worked out from them
 * (account-export.ts) as rankings.ratingHistory, first, so a failed read leaves no "exported" audit entry.
 * Without it (no rankings store) rankings.ratingHistory is null. `venueLinks` adds the halls the account is on
 * the staff of and the hall pages it owns as venues (account-export.ts), read first for the same reason; null without it.
 */
export async function exportAccount(
  store: AccountStore,
  input: { userId: string },
  ratingHistory?: RatingHistorySource,
  venueLinks?: VenueLinksSource,
): Promise<AccountOutcome<Record<string, unknown>>> {
  const [history, venues] = await Promise.all([ratingHistory ? ratingHistory(input.userId) : null, venueLinks ? venueLinks(input.userId) : null]);
  const doc = await store.exportData(input.userId);
  if (!doc) return no("not-signed-in", GONE);
  const rankings = doc.rankings;
  if (rankings && typeof rankings === "object" && !Array.isArray(rankings)) {
    return ok({ ...doc, rankings: { ...(rankings as Record<string, unknown>), ratingHistory: history }, venues });
  }
  return ok({ ...doc, venues });
}

/**
 * Deletes the caller's account. `beforeDelete` runs once the deletion is
 * confirmed and allowed, before anything is deleted: it stops what would go
 * on without the account (memberships.ts's endMembershipsOf cancels Stripe
 * subscriptions). If it throws, nothing is deleted.
 */
export async function deleteAccount(
  store: AccountStore,
  input: { userId: string; confirm: string },
  beforeDelete?: (userId: string) => Promise<unknown>,
): Promise<AccountOutcome<DeleteAccountReply>> {
  if (!isDeleteConfirmation(input.confirm)) return no("invalid", `Type "${DELETE_CONFIRMATION}" to confirm.`, "confirm");
  const row = await store.get(input.userId);
  if (row) {
    const allowed = checkDeletion({ roles: rolesFrom(row), admins: row.admins });
    if (!allowed.ok) return no("refused", allowed.message);
  }
  // A venue account's only owner (decision 0053): refused before beforeDelete, so no membership is
  // ended for a delete that can't happen. The database checks again under the venues' locks.
  const waits = await store.deletionCheck(input.userId);
  if (waits.halls.length) return no("refused", lastOwnerDeleteMessage(waits.halls.map((h) => h.name)));
  if (beforeDelete) await beforeDelete(input.userId);
  const result = await store.delete(input.userId);
  if (result === "last-admin") {
    return no("refused", "You are Runout's only admin. Make someone else an admin before you delete your account.");
  }
  if (result === "last-owner") {
    // Another owner left in between: say which venues, as read now.
    const now = await store.deletionCheck(input.userId);
    return no("refused", lastOwnerDeleteMessage(now.halls.length ? now.halls.map((h) => h.name) : ["a venue account"]));
  }
  return ok({ deleted: true, signInRemoved: result === "deleted" });
}

/** What deleting the caller's account waits on (GET /api/v1/account/deletion): the venue accounts they are the only owner of. */
export async function deletionCheck(store: AccountStore, input: { userId: string }): Promise<AccountOutcome<DeletionCheck>> {
  return ok(await store.deletionCheck(input.userId));
}

export async function setRole(
  store: AccountStore,
  input: { userId: string; targetId: string | null; role: string | null; grant: boolean },
): Promise<AccountOutcome<RoleReply>> {
  return withAccount(store, input.userId, "grant-roles", async (actor) => {
    if (!input.targetId) return no("not-found", "There is no such account.", "userId");
    if (!isGrantableRole(input.role)) return no("not-found", "There is no such role. The roles are director, venue_staff and admin.", "role");
    const role = input.role;
    const target = input.targetId === input.userId ? actor : await store.get(input.targetId);
    if (!target) return no("not-found", "There is no such account.", "userId");
    const allowed = checkRoleChange({
      actorRoles: rolesFrom(actor),
      targetIsActor: input.targetId === input.userId,
      role,
      grant: input.grant,
      admins: actor.admins,
      targetHasRole: target.roles.includes(role),
    });
    if (!allowed.ok) return no(allowed.code === "forbidden" ? "forbidden" : "refused", allowed.message);
    const status = await store.setRole(input.userId, input.targetId, role, input.grant);
    if (status === "no-account") return no("not-found", "There is no such account.", "userId");
    if (status === "last-admin") return no("refused", "Runout needs at least one admin. Make someone else an admin first.");
    return ok({ userId: input.targetId, role, granted: input.grant, changed: status === "changed" });
  });
}

export const AUDIT_PAGE = 50;
export const MAX_AUDIT_PAGE = 200;

/** The words when a search is too short or too long to send. */
export const FIND_TOO_SHORT = `Type at least ${FIND_MIN} letters of a name, or a whole email address (at most ${FIND_MAX} characters).`;

export function findAccounts(store: AccountStore, input: { userId: string; query: string | null }): Promise<AccountOutcome<FindAccountsReply>> {
  return withAccount(store, input.userId, "grant-roles", async () => {
    const query = (input.query ?? "").trim();
    if (query.length < FIND_MIN || query.length > FIND_MAX) return no("invalid", FIND_TOO_SHORT, "query");
    const found = await store.findAccounts(input.userId, query);
    return ok({ accounts: found.map((a) => ({ ...a, roles: rolesOf(a.roles) })) });
  });
}

export function readAudit(
  store: AccountStore,
  input: { userId: string; limit: number | null; before: number | null; action?: string | null; account?: string | null },
): Promise<AccountOutcome<AuditReply>> {
  return withAccount(store, input.userId, "read-audit-log", async () => {
    const limit = Math.min(Math.max(1, input.limit ?? AUDIT_PAGE), MAX_AUDIT_PAGE);
    const page = await store.auditPage(input.userId, limit, input.before, { action: input.action ?? null, account: input.account ?? null });
    const entries = page.entries;
    return ok({ entries, nextBefore: entries.length === limit ? entries[entries.length - 1].id : null, actions: page.actions });
  });
}

export function purgeAudit(store: AccountStore, input: { userId: string; now: number }): Promise<AccountOutcome<PurgeReply>> {
  return withAccount(store, input.userId, "read-audit-log", async (actor) => {
    if (!can(rolesFrom(actor), "grant-roles")) return no("forbidden", NOT_ADMIN);
    const before = auditCutoff(input.now);
    const purged = await store.purgeAudit(input.userId, before);
    return ok({ purged, before: before.toISOString() });
  });
}
