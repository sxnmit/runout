// Hall tools on the phone: what a hall's owner and staff can do on the web, through the same
// server routes and the same rules (docs/decisions/0049-phone-hall-tools.md):
//   - venue accounts (the room: staff, invites, membership plans and members), served by
//     packages/api/src/server/venue-handle.ts and memberships.ts, as apps/events/components/
//     venue-staff.tsx and memberships.tsx use them;
//   - hall pages (the public listing), served by venue-finder-handle.ts, as apps/events/
//     components/venues.tsx uses them.
// The server decides every time; the phone only keeps a button away from someone the server
// would refuse. This file holds the paths, the read states and the words every hall screen
// shares. Pure: the screens' hooks pass in the app's api and the clock.

import { route, type Api, type ApiCall } from "../api.ts";

export const HALL_PATHS = {
  /** The caller's venue accounts and their role at each. */
  accounts: "/venues",
  /** One venue account: DELETE with { confirm: its name } (owner, decision 0053). */
  venueAccount: (venueId: string) => route`/venues/${venueId}`,
  staff: (venueId: string) => route`/venues/${venueId}/staff`,
  invites: (venueId: string) => route`/venues/${venueId}/invites`,
  invite: (venueId: string, inviteId: string) => route`/venues/${venueId}/invites/${inviteId}`,
  member: (venueId: string, userId: string) => route`/venues/${venueId}/staff/${userId}`,
  peek: "/invites/peek",
  accept: "/invites/accept",
  plans: (venueId: string) => route`/memberships/venues/${venueId}/plans`,
  /** Closed plans too: the venue's staff only. */
  allPlans: (venueId: string) => `${route`/memberships/venues/${venueId}/plans`}?all=1`,
  plan: (venueId: string, planId: string) => route`/memberships/venues/${venueId}/plans/${planId}`,
  members: (venueId: string, status?: string) => `${route`/memberships/venues/${venueId}/members`}${status ? route`?status=${status}` : ""}`,
  cancelMember: (venueId: string, membershipId: string) => route`/memberships/venues/${venueId}/members/${membershipId}/cancel`,
  /** The hall pages the caller owns. */
  halls: "/venue-profiles/mine",
  hall: (hallId: string) => route`/venue-profiles/${hallId}`,
  hallHidden: (hallId: string) => route`/venue-profiles/${hallId}/hidden`,
} as const;

/** The in-app screens. */
export const HALL_ROUTES = {
  hub: "/venues/manage",
  venue: (venueId: string) => `/venues/manage/${encodeURIComponent(venueId)}`,
  memberships: (venueId: string) => `/venues/manage/${encodeURIComponent(venueId)}/memberships`,
  hall: (hallId: string) => `/venues/manage/hall/${encodeURIComponent(hallId)}`,
  invite: "/venue-invite",
} as const;

export const OFF_WORDS = "This version of the app can't sign in, so hall tools aren't available here.";
export const NO_SERVER = "This version of the app isn't set up to reach Runout.";
export const LEGACY_WORDS = "Venue tools aren't switched on here yet.";
export const STALE_WORDS = "Couldn't reach Runout, so this is what was loaded before. Pull down to try again.";
/** What someone not on a venue's staff sees: the same whether or not the venue exists. */
export const NOT_STAFF_WORDS = "You are not on this venue's staff.";
export const NOT_HALL_OWNER_WORDS = "Only this hall page's owner or a Runout admin can change it.";
export const SIGN_IN_AGAIN = "Sign in again to do this.";

/** A screen's read: what it shows before, during and after asking the server. */
export type Load<T> =
  /** This build has no sign-in, or no server address. */
  | { kind: "off"; message: string }
  | { kind: "loading" }
  | { kind: "signed-out" }
  /** Signed in, but not on this venue's staff (or not this hall page's owner): nothing of it is shown. */
  | { kind: "not-allowed"; message: string }
  /** No answer from Runout and nothing loaded yet. */
  | { kind: "offline"; message: string }
  | { kind: "error"; message: string }
  /** `stale`: the last reread failed, so this is what was loaded before. */
  | { kind: "ready"; data: T; stale: string | null };

const isOffline = (code: string) => code === "offline" || code === "timeout";

/**
 * What a failed read means for the screen. `before` is what was on screen: a reread that gets
 * no answer keeps it with a note. A refusal never keeps it: once the server says no, what
 * was shown goes.
 */
export function failedLoad<T>(reply: Extract<ApiCall<unknown>, { ok: false }>, before: Load<T>, notAllowed: string = NOT_STAFF_WORDS): Load<T> {
  if (reply.code === "not-signed-in") return { kind: "signed-out" };
  if (reply.code === "no-server") return { kind: "off", message: NO_SERVER };
  if (reply.code === "forbidden" || reply.code === "not-found") return { kind: "not-allowed", message: notAllowed };
  if (reply.code === "use-legacy") return { kind: "off", message: LEGACY_WORDS };
  if (isOffline(reply.code)) {
    if (before.kind === "ready") return { ...before, stale: STALE_WORDS };
    return { kind: "offline", message: reply.message };
  }
  if (before.kind === "ready") return { ...before, stale: reply.message };
  return { kind: "error", message: reply.message };
}

/** A step's refusal as the screen shows it: the server's words, and the field it named. */
export type Problem = { message: string; field: string | null };

export const problemOf = (reply: Extract<ApiCall<unknown>, { ok: false }>): Problem =>
  reply.code === "not-signed-in" ? { message: SIGN_IN_AGAIN, field: null } : { message: reply.message, field: reply.field };

/** The parts every hall screen's controller is handed. */
export type HallDeps = {
  api: Api;
  now: () => number;
  /** False when this build has no sign-in at all. */
  signInOn: boolean;
};

/** A date as the hall screens show it: "Jan 24, 2027" (the phone's own zone, as the web page). */
export const dayText = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });

/**
 * What an auth event means for a hall screen. `shown` is whose venue is on screen (undefined
 * until the first answer says who is signed in). The first answer only says who; a token
 * refresh, or the web's SIGNED_IN for the same person on tab focus, changes nothing. A
 * sign-out, or a sign-in as someone else, resets the screen. Supabase's setSession for a
 * direct A-to-B switch sends SIGNED_IN for B with no SIGNED_OUT first, so that has to reset too.
 */
export function onAuthEvent(event: string, who: string | null, shown: string | null | undefined): { reset: boolean; shown: string | null | undefined } {
  if (event === "INITIAL_SESSION") return { reset: false, shown: who };
  if (event === "SIGNED_OUT") return { reset: true, shown: null };
  if (event === "SIGNED_IN" && who !== shown) return { reset: true, shown: who };
  return { reset: false, shown };
}
