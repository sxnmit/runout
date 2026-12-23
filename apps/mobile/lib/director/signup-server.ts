// DMS3 stub (apps/mobile/tests/dms3-contract.md, "lib/director/signup-server.ts"). The three
// director sign-up routes the phone uses, through @runout/api/client (signupsFromServer,
// signupSettingsOnServer, registrationStatusOnServer) with the app's server origin. The key
// goes only in the Authorization header. The list holds players' phones and emails: it is
// answered to the caller and kept nowhere here.

import type { ServerSignupChange, ServerSignupList } from "@runout/api/client";
import type { SignupSummary } from "@runout/api/contract";
import type { RegistrationStatus } from "@runout/domain/signup";

export type SignupServer = {
  /** GET /api/v1/events/:id/signups with the key. */
  list(request: { id: string; key: string }): Promise<ServerSignupList>;
  /** PUT /api/v1/events/:id/signup-settings with the key: body { open, cap } only. */
  settings(request: { id: string; key: string; open: boolean; cap: number | null }): Promise<ServerSignupChange<SignupSummary>>;
  /** PATCH /api/v1/events/:id/signups/:registrationId with the key: body { status } only. */
  status(request: { id: string; key: string; registrationId: string; status: RegistrationStatus }): Promise<ServerSignupChange<null>>;
};

/** `origin` null (no server set in this build): every call answers { status: "error" } and sends nothing. */
export function createSignupServer(opts: { origin: string | null; fetch?: typeof fetch; timeoutMs?: number }): SignupServer {
  throw new Error(`DMS3: createSignupServer is not built yet (${opts.origin === null ? "no server" : "server"})`);
}
