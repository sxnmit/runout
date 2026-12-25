// The four director sign-up routes the phone uses, through @runout/api/client (signupsFromServer,
// signupSettingsOnServer, registrationStatusOnServer, signupDetailsOnServer) with the app's server origin. The key
// goes only in the Authorization header. The list holds players' phones and emails: it is
// answered to the caller and kept nowhere here.

import {
  registrationStatusOnServer,
  signupDetailsOnServer,
  signupSettingsOnServer,
  signupsFromServer,
  type ServerSignupChange,
  type ServerSignupList,
} from "@runout/api/client";
import type { SignupDetailsReply, SignupSummary } from "@runout/api/contract";
import type { RegistrationStatus } from "@runout/domain/signup";
import { DEFAULT_TIMEOUT_MS } from "../api.ts";

export type SignupServer = {
  /** GET /api/v1/events/:id/signups with the key. */
  list(request: { id: string; key: string }): Promise<ServerSignupList>;
  /** PUT /api/v1/events/:id/signup-settings with the key: body { open, cap } only. */
  settings(request: { id: string; key: string; open: boolean; cap: number | null }): Promise<ServerSignupChange<SignupSummary>>;
  /** PATCH /api/v1/events/:id/signups/:registrationId with the key: body { status } only. */
  status(request: { id: string; key: string; registrationId: string; status: RegistrationStatus }): Promise<ServerSignupChange<null>>;
  /** PUT /api/v1/events/:id/signups/:registrationId/details with the key: body { name, phone, email } only. */
  details(request: { id: string; key: string; registrationId: string; name: string; phone: string; email: string }): Promise<ServerSignupChange<SignupDetailsReply>>;
};

/** `origin` null (no server set in this build): every call answers { status: "error" } and sends nothing. */
export function createSignupServer(opts: { origin: string | null; fetch?: typeof fetch; timeoutMs?: number }): SignupServer {
  const { origin } = opts;
  if (origin === null) {
    return {
      list: async () => ({ status: "error" }),
      settings: async () => ({ status: "error" }),
      status: async () => ({ status: "error" }),
      details: async () => ({ status: "error" }),
    };
  }
  const options = { origin, timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  return {
    list: ({ id, key }) => signupsFromServer({ id, key }, options),
    settings: ({ id, key, open, cap }) => signupSettingsOnServer({ id, key, open, cap }, options),
    status: ({ id, key, registrationId, status }) => registrationStatusOnServer({ id, key, registrationId, status }, options),
    details: ({ id, key, registrationId, name, phone, email }) => signupDetailsOnServer({ id, key, registrationId, name, phone, email }, options),
  };
}
