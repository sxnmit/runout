// A typed client for the accounts routes (account-contract.ts), for the web
// app now and the mobile app later. Browser-safe: it imports only the
// contract. Every call takes the signed-in user's Supabase access token and
// never throws: it answers { ok: true, data } or { ok: false, ... } in plain words.

import type { ApiReply } from "./contract.ts";
import type { VenueAccountReply } from "./venue-finder-contract.ts";
import type {
  AdminUnlinkReply,
  AuditFilter,
  AuditReply,
  ClaimPlayerReply,
  CreateAccountBody,
  DuplicatesReply,
  MergePreviewReply,
  MergeReply,
  PlayerSearchReply,
  FindAccountsReply,
  DeleteAccountReply,
  GetAccountReply,
  LinkPlayerReply,
  PurgeReply,
  RoleReply,
  SignInEmailReply,
} from "./account-contract.ts";

export type AccountCall<T> =
  | { ok: true; data: T }
  /**
   * code: the server's error code, or "offline" (no answer) or "bad-reply".
   * field: the input the message is about, when the server named one.
   */
  | { ok: false; code: string; message: string; field: string | null; status: number };

export type AccountClientOptions = { origin?: string; fetch?: typeof fetch; timeoutMs?: number };

const OFFLINE = "Couldn't reach Runout. Check your connection and try again.";

export async function call<T>(token: string, method: string, path: string, body: unknown, opts: AccountClientOptions): Promise<AccountCall<T>> {
  const send = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(`${opts.origin ?? ""}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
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

export const accountClient = (token: string, opts: AccountClientOptions = {}) => ({
  get: () => call<GetAccountReply>(token, "GET", "/api/v1/account", undefined, opts),
  create: (body: CreateAccountBody) => call<GetAccountReply>(token, "POST", "/api/v1/account", body, opts),
  rename: (displayName: string) => call<GetAccountReply>(token, "PATCH", "/api/v1/account", { displayName }, opts),
  remove: (confirm: string) => call<DeleteAccountReply>(token, "DELETE", "/api/v1/account", { confirm }, opts),
  exportData: () => call<Record<string, unknown>>(token, "GET", "/api/v1/account/export", undefined, opts),
  /** version: the version the person was shown (the reply's `versions`); a yes to terms or privacy must send it. */
  setConsent: (kind: string, granted: boolean, version?: string) =>
    call<GetAccountReply>(token, "PUT", `/api/v1/account/consents/${encodeURIComponent(kind)}`, version === undefined ? { granted } : { granted, version }, opts),
  linkPlayer: (eventId: string, code: string) => call<LinkPlayerReply>(token, "POST", "/api/v1/account/players", { eventId, code }, opts),
  unlinkPlayer: (playerId: string) => call<GetAccountReply>(token, "DELETE", `/api/v1/account/players/${encodeURIComponent(playerId)}`, undefined, opts),
  /** The one-time code a director showed, as typed (decision 0046). */
  claimPlayer: (code: string) => call<ClaimPlayerReply>(token, "POST", "/api/v1/account/claims", { code }, opts),
  /** Admin: remove one account's link to one player record. */
  adminUnlinkPlayer: (userId: string, playerId: string) =>
    call<AdminUnlinkReply>(token, "DELETE", `/api/v1/admin/accounts/${encodeURIComponent(userId)}/players/${encodeURIComponent(playerId)}`, undefined, opts),
  signInEmail: () => call<SignInEmailReply>(token, "GET", "/api/v1/account/email", undefined, opts),
  changeEmail: (email: string) => call<SignInEmailReply>(token, "POST", "/api/v1/account/email", { email }, opts),
  cancelEmailChange: () => call<SignInEmailReply>(token, "DELETE", "/api/v1/account/email", undefined, opts),
  setRole: (userId: string, role: string, grant: boolean) =>
    call<RoleReply>(token, grant ? "PUT" : "DELETE", `/api/v1/admin/accounts/${encodeURIComponent(userId)}/roles/${encodeURIComponent(role)}`, undefined, opts),
  // A POST so the words (often an email) never sit in a URL.
  findAccounts: (query: string) => call<FindAccountsReply>(token, "POST", "/api/v1/admin/accounts/search", { query }, opts),
  audit: (limit?: number, before?: number, filter: AuditFilter = {}) => {
    const q = new URLSearchParams();
    if (limit) q.set("limit", String(limit));
    if (before) q.set("before", String(before));
    if (filter.action) q.set("action", filter.action);
    if (filter.account) q.set("account", filter.account);
    const qs = q.toString();
    return call<AuditReply>(token, "GET", `/api/v1/admin/audit${qs ? `?${qs}` : ""}`, undefined, opts);
  },
  purgeAudit: () => call<PurgeReply>(token, "POST", "/api/v1/admin/audit/purge", undefined, opts),
  unlinkHallAccount: (hallId: string) =>
    call<VenueAccountReply>(token, "DELETE", `/api/v1/admin/venue-profiles/${encodeURIComponent(hallId)}/account`, undefined, opts),
  /** Admin: likely duplicate player records (decision 0052). */
  playerDuplicates: () => call<DuplicatesReply>(token, "GET", "/api/v1/admin/players/duplicates", undefined, opts),
  /** Admin: player records by part of a name, or by id. A POST so the words never sit in a URL. */
  findPlayers: (query: string) => call<PlayerSearchReply>(token, "POST", "/api/v1/admin/players/search", { query }, opts),
  /** Admin: what merging two records would do. Nothing changes. */
  previewMerge: (a: string, b: string) =>
    call<MergePreviewReply>(token, "GET", `/api/v1/admin/players/merge?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`, undefined, opts),
  /** Admin: the merge, with the preview's token. */
  mergePlayers: (a: string, b: string, mergeToken: string) => call<MergeReply>(token, "POST", "/api/v1/admin/players/merge", { a, b, token: mergeToken }, opts),
});

export type AccountClient = ReturnType<typeof accountClient>;
