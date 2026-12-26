// Claiming past results on the phone (decision 0046), both sides, kept free of
// React so tests run it with fake calls:
//   - the player types a director's one-time code on their account
//     (POST /api/v1/account/claims), then the account is read again so the new
//     record shows at once;
//   - the director makes a code for a typed-in walk-in on the Players tab, or
//     removes a wrong link (the event's key, through @runout/api/client).
// Nothing is matched by name, phone or email, and a code that can't be one is
// never sent: it would only use up one of the account's tries.

import { claimCodeOnServer, claimUndoOnServer, type ServerSignupChange } from "@runout/api/client";
import type { ClaimPlayerReply, GetAccountReply } from "@runout/api/account-contract";
import type { ClaimCodeReply, ClaimUndoReply } from "@runout/api/contract";
import { CLAIM_LINK_REMOVED, claimAlready, claimLinked, isClaimableEntry, normalizeClaimCode } from "@runout/domain/claims";
import type { EditResult } from "./account.ts";
import type { Api } from "./api.ts";

export const NOT_A_CODE = "A claim code is 8 letters and numbers, like ABCD-EFGH.";
const OFFLINE = "Couldn't reach Runout, so nothing changed. Check your connection and try again.";
const SIGNED_OUT = "You're signed out. Sign in again to claim your results.";
const NO_CLAIMS_HERE = "This server can't make claim codes yet. Nothing was changed.";

/** The player's claim: checked here first, then sent; on success the account comes back read again. */
export async function claimPastResults(api: Pick<Api, "post" | "get">, typed: string): Promise<EditResult> {
  const code = normalizeClaimCode(typed);
  if (!code) return { ok: false, message: NOT_A_CODE, field: null, code: "invalid" };
  const claimed = await api.post<ClaimPlayerReply>("/account/claims", { code: typed }, { auth: "required" });
  if (!claimed.ok) {
    const message = claimed.code === "offline" || claimed.code === "timeout" ? OFFLINE : claimed.code === "not-signed-in" ? SIGNED_OUT : claimed.message;
    return { ok: false, message, field: null, code: claimed.code };
  }
  const said = claimed.data.already ? claimAlready(claimed.data.name) : claimLinked(claimed.data.name);
  const read = await api.get<GetAccountReply>("/account", { auth: "required" });
  if (!read.ok || !read.data.account) return { ok: false, message: `${said} Pull down to see it.`, field: null, code: "reread" };
  return { ok: true, account: read.data.account, message: said };
}

export type ClaimServer = {
  /** POST /api/v1/events/:id/players/:entryId/claim-code with the key, no body. */
  code(request: { id: string; key: string; entryId: string }): Promise<ServerSignupChange<ClaimCodeReply>>;
  /** DELETE /api/v1/events/:id/players/:entryId/account with the key, no body. */
  undo(request: { id: string; key: string; entryId: string }): Promise<ServerSignupChange<ClaimUndoReply>>;
};

/** `origin` null (no server in this build): every call answers { status: "error" } and sends nothing. */
export function createClaimServer(opts: { origin: string | null; fetch?: typeof fetch; timeoutMs?: number }): ClaimServer {
  const { origin } = opts;
  if (origin === null) return { code: async () => ({ status: "error" }), undo: async () => ({ status: "error" }) };
  const options = { origin, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  return { code: (r) => claimCodeOnServer(r, options), undo: (r) => claimUndoOnServer(r, options) };
}

const failed = (r: Exclude<ServerSignupChange<unknown>, { status: "changed" }>) =>
  r.status === "refused" ? r.message : r.status === "use-legacy" ? NO_CLAIMS_HERE : "Couldn't reach Runout. Nothing was changed. Try again.";

/** Makes a code for one walk-in: the code, the name on the list and when it stops, or the words for why not. */
export async function makeClaimCode(server: ClaimServer, request: { id: string; key: string; entryId: string }): Promise<{ ok: true; code: string; expiresAt: string } | { ok: false; message: string }> {
  const r = await server.code(request);
  return r.status === "changed" ? { ok: true, code: r.value.code, expiresAt: r.value.expiresAt } : { ok: false, message: failed(r) };
}

/** Removes any account link from one walk-in. The same words whether or not anyone was linked. */
export async function removeClaim(server: ClaimServer, request: { id: string; key: string; entryId: string }): Promise<{ ok: boolean; message: string }> {
  const r = await server.undo(request);
  return r.status === "changed" ? { ok: true, message: CLAIM_LINK_REMOVED } : { ok: false, message: failed(r) };
}

/** Which rows of the list get a claim code: typed-in walk-ins only, and only once the event is on the server. */
export function claimableIds(players: { id: string; registrationId?: string | null }[], onServer: boolean): Set<string> {
  return new Set(onServer ? players.filter(isClaimableEntry).map((p) => p.id) : []);
}
