// The accounts routes' contract (/api/v1/account and /api/v1/admin): request
// bodies as zod schemas and the reply shapes, shared by the server
// (server/account-handle.ts) and the browser client (account-client.ts).
// Errors use contract.ts's codes and shape.
//
//   GET    /api/v1/account                        your account, or { account: null } before you make one
//   POST   /api/v1/account                        make it: display name and consent
//   PATCH  /api/v1/account                        change the display name
//   DELETE /api/v1/account                        delete it ({ confirm: "delete my account" }); 409 refused
//                                                  while you are a venue account's only owner (0053)
//   GET    /api/v1/account/deletion               what the delete waits on: the venue accounts you are
//                                                  the only owner of (decision 0053)
//   GET    /api/v1/account/export                 everything Runout keeps about you, as JSON
//   PUT    /api/v1/account/consents/:kind         give or withdraw one consent (marketing; terms and privacy only on)
//   POST   /api/v1/account/players                link a player record by a sign-up's private code
//   DELETE /api/v1/account/players/:playerId      unlink one
//   POST   /api/v1/account/claims                 link a walk-in's player record with the one-time code its
//                                                  event's director showed you ({ code }); counted per account
//                                                  before the code is read (decision 0046)
//   DELETE /api/v1/admin/accounts/:userId/players/:playerId   remove one account's link to one player
//                                                  record, however it was made (admin; logged)
//   POST   /api/v1/admin/accounts/search          find accounts by exact email or part of a name (admin);
//                                                  the words go in the body, never the address, so no
//                                                  request log (ours or Vercel's) holds a searched email
//   GET    /api/v1/account/email                  the sign-in email and a change waiting for its confirm link
//   POST   /api/v1/account/email                  ask Supabase Auth to change it ({ email }); the same answer
//                                                  whether or not another account has that address
//   DELETE /api/v1/account/email                  cancel a waiting change
//   PUT    /api/v1/admin/accounts/:userId/roles/:role     grant a role (admin)
//   DELETE /api/v1/admin/accounts/:userId/roles/:role     take it away (admin)
//   GET    /api/v1/admin/audit?limit=&before=&action=&account=
//                                                  the newest audit entries, filtered by one action
//                                                  and by one account (who acted or to whom) (admin)
//   POST   /api/v1/admin/audit/purge              run retention now (admin)
//   DELETE /api/v1/admin/venue-profiles/:id/account   clear a hall page's link to a venue account
//                                                  (admin; logged; venue-finder-contract.ts's VenueAccountReply)

import { z } from "zod";
import type { ConsentKind, GrantableRole, Role } from "@runout/domain/accounts";
import type { DeletionCheck } from "@runout/domain/venue-close";
import { EventId } from "./contract.ts";

/** Long enough for any real name; the rule (60 characters) is checked after cleaning, with the domain's own words. */
const Name = z.string().max(400);

const Version = z.string().max(100);

/**
 * versions: the version of each document the sign-up form showed (GetAccountReply's `versions`).
 * The server records a yes only for the current version: none sent is refused (400), an older one
 * is a conflict (409) with nothing written, so the form shows the new version to agree to.
 */
export const CreateAccountBody = z.strictObject({
  displayName: Name,
  consents: z.strictObject({ terms: z.boolean(), privacy: z.boolean(), marketing: z.boolean().optional() }),
  versions: z.strictObject({ terms: Version.optional(), privacy: Version.optional(), marketing: Version.optional() }).optional(),
});
export type CreateAccountBody = z.infer<typeof CreateAccountBody>;

export const UpdateAccountBody = z.strictObject({ displayName: Name });
export type UpdateAccountBody = z.infer<typeof UpdateAccountBody>;

export const DeleteAccountBody = z.strictObject({ confirm: z.string().max(100) });
export type DeleteAccountBody = z.infer<typeof DeleteAccountBody>;

/** version: the version of the document the person was shown (the account reply's `versions`). A yes to terms or privacy must send it. */
export const ConsentBody = z.strictObject({ granted: z.boolean(), version: Version.optional() });
export type ConsentBody = z.infer<typeof ConsentBody>;

export const LinkPlayerBody = z.strictObject({ eventId: EventId, code: z.string().max(64) });
export type LinkPlayerBody = z.infer<typeof LinkPlayerBody>;

/** POST /api/v1/account/claims: the claim code a director showed, as typed (decision 0046). */
export const ClaimPlayerBody = z.strictObject({ code: z.string().max(40) });
export type ClaimPlayerBody = z.infer<typeof ClaimPlayerBody>;

/** Long enough for any typed address; the rule (254 characters, a real address shape) is the domain's. */
export const ChangeEmailBody = z.strictObject({ email: z.string().max(400) });
export type ChangeEmailBody = z.infer<typeof ChangeEmailBody>;

/** The sign-in email, and a change waiting for its confirm link (address and when it was asked for), or null. */
export type SignInEmailReply = { email: string; pending: { email: string; sentAt: string } | null };

export type ConsentState = { kind: ConsentKind; version: string; granted: boolean; at: string; current: boolean };

export type AccountReply = {
  userId: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
  roles: Role[];
  players: { playerId: string; name: string; linkedAt: string }[];
  /** The newest record of each kind. */
  consents: ConsentState[];
  /** True when the current terms or privacy notice still needs a yes (a new version since). */
  needsConsent: boolean;
  /** The current version of each document: what the agree card shows, and the version a yes must send back. */
  versions: Record<ConsentKind, string>;
};

/**
 * versions: the current version of each document, also when there is no account yet: what the
 * finish-your-account form shows and sends back with the ticks (CreateAccountBody's `versions`).
 */
export type GetAccountReply = { account: AccountReply | null; versions: Record<ConsentKind, string> };
export type LinkPlayerReply = { playerId: string; name: string; already: boolean };
/** A claim answers as a link does: the record, its name on the list, and whether it was already yours. */
export type ClaimPlayerReply = LinkPlayerReply;
/** DELETE /api/v1/admin/accounts/:userId/players/:playerId: the link is gone. */
export type AdminUnlinkReply = { removed: true };
export type DeleteAccountReply = { deleted: true; signInRemoved: boolean };
/**
 * GET /api/v1/account/deletion: what the delete waits on (decision 0053). `halls` lists the venue
 * accounts the caller is the only owner of, by name; removable means its owner may delete it
 * (DELETE /api/v1/venues/:venueId). Empty: nothing stops the delete.
 */
export type DeletionCheckReply = DeletionCheck;
export type RoleReply = { userId: string; role: GrantableRole; granted: boolean; changed: boolean };
/** actorName and subjectName: the account's display name now, or null once it is gone (the log holds ids only). */
export type AuditEntry = {
  id: number;
  at: string;
  actor: string | null;
  subject: string | null;
  action: string;
  detail: unknown;
  actorName: string | null;
  subjectName: string | null;
};
/** actions: every action the log holds, for a filter. */
export type AuditReply = { entries: AuditEntry[]; nextBefore: number | null; actions: string[] };
export type AuditFilter = { action?: string | null; account?: string | null };

/** An account an admin found: no email or other contact detail, even when it matched by email. */
export type FoundAccount = { userId: string; displayName: string; createdAt: string; roles: Role[]; matchedBy: "email" | "name" };
export type FindAccountsReply = { accounts: FoundAccount[] };
/** A search's words, in the body only. The length rule (FIND_MIN to FIND_MAX once trimmed) is the server's, with a plain message. */
export const FindAccountsBody = z.strictObject({ query: z.string().max(1000) });
export type FindAccountsBody = z.infer<typeof FindAccountsBody>;

/** The shortest and longest search an admin may send. */
export const FIND_MIN = 2;
export const FIND_MAX = 200;
export type PurgeReply = { purged: number; before: string };
