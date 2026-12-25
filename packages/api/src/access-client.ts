// A typed client for the device access routes (access-contract.ts), for the web and phone apps.
// Browser-safe. Every call takes the signed-in user's Supabase access token and never throws.

import { call, type AccountCall, type AccountClientOptions } from "./account-client.ts";
import type { AccessKind, AccessReply, ClaimReply, DeviceKind, RecoverReply, RemoveDeviceReply } from "./access-contract.ts";

export type AccessCall<T> = AccountCall<T>;

export const accessClient = (token: string, opts: AccountClientOptions = {}) => ({
  /** Links a thing this device holds the key for to the account. The key goes in the body only. */
  claim: (kind: AccessKind, id: string, key: string) => call<ClaimReply>(token, "POST", "/api/v1/access/claim", { kind, id, key }, opts),
  /** "Get my events back" on this device. */
  recover: (device: DeviceKind, deviceId: string | null) => call<RecoverReply>(token, "POST", "/api/v1/access/recover", { device, deviceId }, opts),
  list: () => call<AccessReply>(token, "GET", "/api/v1/access", undefined, opts),
  removeDevice: (deviceId: string) => call<RemoveDeviceReply>(token, "DELETE", `/api/v1/access/devices/${encodeURIComponent(deviceId)}`, undefined, opts),
});

export type AccessClient = ReturnType<typeof accessClient>;
