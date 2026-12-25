// The device access routes (migration 0232, docs/decisions/0041-get-my-events-back.md): an
// account links what it holds the key for, and on a new phone or browser gets its powers back.
// Safe for browsers: no server code, no database, no secrets.
//
//   POST   /api/v1/access/claim               link a thing to the signed-in account (key in the body);
//                                              with a device, also this device's key for it (0234)
//   POST   /api/v1/access/recover             "Get my events back": fresh device keys for this device
//   GET    /api/v1/access                     this account's devices and what it owns (names only)
//   DELETE /api/v1/access/devices/:deviceId   remove a device; its keys stop working at once
//
// Every route needs the Supabase sign-in token (Authorization: Bearer). A thing's key never goes
// in a URL; the device keys come back once, in recover's no-store answer.

import { z } from "zod";
import { Uuid } from "./contract.ts";

export const ACCESS_KINDS = ["event", "league", "team"] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];
export const DEVICE_KINDS = ["phone", "browser"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Most things one recovery hands keys for, newest linked first. */
export const MAX_RECOVERED = 100;
/** Most devices one account may have with recovered access. */
export const MAX_DEVICES = 10;

export const ClaimBody = z
  .object({
    kind: z.enum(ACCESS_KINDS),
    /** An event id, or a league's or team's UUID. */
    id: z.string().min(1).max(64),
    /** The thing's key as this device holds it: the director key, operator key or captain code. */
    key: z.string().min(8).max(200),
    /**
     * 0234: also give this device its own key for this one thing (and no other key on it changes),
     * as a phone does right after making a league (docs/decisions/0043 D-P03).
     */
    device: z.enum(DEVICE_KINDS).optional(),
    /** With device: this device's id from an earlier recovery or claim, so its other keys stay with it. */
    deviceId: Uuid.nullable().optional(),
  })
  .strict();
export type ClaimBody = z.infer<typeof ClaimBody>;

export const RecoverBody = z
  .object({
    device: z.enum(DEVICE_KINDS),
    /** This device's id from an earlier recovery, so it gets new keys in place of its old ones. */
    deviceId: Uuid.nullable().optional(),
  })
  .strict();
export type RecoverBody = z.infer<typeof RecoverBody>;

/**
 * claimed: now this account's. already: it was. With `device` in the body, also this device's id
 * and its own key for the thing (once, in this no-store answer); both are missing if the server
 * couldn't give one.
 */
export type ClaimReply = { status: "claimed" | "already"; deviceId?: string; key?: string };

export type RecoveredThing = {
  kind: AccessKind;
  id: string;
  name: string;
  /** The device key for it, for this device only. Keep it where the thing's own key would go. */
  key: string;
  /** Events: which director screen runs it. */
  eventKind?: "lives" | "team";
  date?: string;
  /** Teams: the league and season they are in. */
  leagueId?: string;
  seasonId?: string;
  leagueName?: string;
};

/** deviceId null: the account owns nothing yet, and no device was added. */
export type RecoverReply = { deviceId: string | null; things: RecoveredThing[] };

export type DeviceView = { id: string; kind: DeviceKind; createdAt: string; lastUsedAt: string; things: number };
export type OwnedView = { kind: AccessKind; id: string; name: string };
export type AccessReply = { devices: DeviceView[]; owned: OwnedView[] };
export type RemoveDeviceReply = { removed: true };
