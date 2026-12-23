// The push notification contract shared by the server and the phone app (PH8). Client safe:
// no server import. The server's routes are in server/push-token.ts; the sender and the
// triggers in server/push-send.ts and server/push-triggers.ts; the phone side in
// apps/mobile/lib/push.ts.

import { z } from "zod";
import { isSignupCode } from "@runout/domain/signup";

/** POST and DELETE /api/v1/events/:id/signups/push-token. Matched before handle.ts sees the path. */
export const PUSH_TOKEN_PATH = /^\/api\/v1\/events\/([^/]+)\/signups\/push-token$/;

/** An Expo push token as getExpoPushTokenAsync gives it. */
export const ExpoPushToken = z
  .string()
  .max(200)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/);

/** The sign-up's private code (32 hex), the proof that the caller holds this sign-up. Never stored with the token. */
export const SignupCodeField = z.string().refine(isSignupCode, "32 hex characters");

/** POST body: save this phone's token for the sign-up the code belongs to. */
export const PushTokenBody = z.strictObject({ code: SignupCodeField, token: ExpoPushToken });
export type PushTokenBody = z.infer<typeof PushTokenBody>;

/** DELETE body: forget the token of the sign-up the code belongs to. */
export const PushTokenDeleteBody = z.strictObject({ code: SignupCodeField });
export type PushTokenDeleteBody = z.infer<typeof PushTokenDeleteBody>;

/** 200 to POST. A code that matches no live sign-up of this event is 404 not-found (fields: code). */
export type PushTokenReply = { saved: true };
/** 200 to DELETE, also when there was nothing to delete (so a retry is safe). */
export type PushTokenDeleteReply = { deleted: boolean };

/** The Android channel the app makes and the server sends on. */
export const PUSH_CHANNEL_ID = "calls";

/** What a notification carries for the tap. Nothing private: ids that are in the public copy. */
export type PushData =
  | { kind: "table"; eventId: string; matchId: string; table: number }
  | { kind: "promoted"; eventId: string };

const EVENT_ID = /^[a-z0-9]{6,16}$/;
const MATCH_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Whether a tap's data is one we sent. Anything else is ignored by the app. */
export function isPushData(x: unknown): x is PushData {
  if (typeof x !== "object" || x === null) return false;
  const d = x as Record<string, unknown>;
  if (typeof d.eventId !== "string" || !EVENT_ID.test(d.eventId)) return false;
  if (d.kind === "promoted") return true;
  return d.kind === "table" && typeof d.matchId === "string" && MATCH_ID.test(d.matchId) && Number.isInteger(d.table) && (d.table as number) > 0;
}

/** The in-app path a tap opens: the event, on that match when there is one. */
export function pushPath(d: PushData): string {
  const event = `/event/${encodeURIComponent(d.eventId)}`;
  return d.kind === "table" ? `${event}?match=${encodeURIComponent(d.matchId)}` : event;
}
