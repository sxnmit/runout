// Who sees the admin pages (/admin/people, /admin/audit): a signed-in account
// with the admin role. Everyone else, signed out, without an account, without
// the role, or on a build with accounts off, gets the app's own not-found page,
// so the pages don't say they exist. The server refuses every admin call from
// a non-admin anyway (403); this only decides what the page draws.

import type { AccountState } from "../use-account.ts";

export type Gate = "wait" | "admin" | "not-found";

export function adminGate(state: AccountState): Gate {
  if (state.kind === "loading") return "wait";
  if (state.kind === "ready" && state.account.roles.includes("admin")) return "admin";
  return "not-found";
}
