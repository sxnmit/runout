// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL (or with one that is not a valid
// connection string), or without RUNOUT_LIMITS_SECRET (the request limits'
// secret), every route answers use-legacy and the app saves and loads the old
// way; loading this file never throws and never logs either value.
//
// The practice routes (/api/v1/practice, issue #293) are handed to
// handlePractice, which also needs RUNOUT_SUPABASE_URL to check the player's
// sign-in token; without it they answer use-legacy.
//
// Push notifications (PH8) are off unless RUNOUT_PUSH is "on": then a save
// that puts a match on a table, and a sign-up change that lets people off the
// waiting list, notify the players' phones after the answer is sent (after()),
// and the phone's push-token route is open. Off, that route answers
// use-legacy and nothing is sent. A second switch, PUSH_TOKENS_ENABLED, must
// be "true" too before the route stores a phone's token or anything is sent
// (off by default everywhere, until Sunny answers how long a token may be
// kept: Waiting page F-3). With RUNOUT_PUSH on and that switch off, saving a
// token answers use-legacy, forgetting one still works, an ended event's
// tokens are still deleted and no phone is called.

import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import {
  billingFromEnv,
  createNotifier,
  endMembershipsOf,
  handle,
  handleAccess,
  handleAccount,
  handleLeague,
  handleMemberships,
  handlePractice,
  handlePushToken,
  handleVenue,
  handleUpcoming,
  handleVenueFinder,
  isAccessPath,
  isAccountPath,
  isLeaguePath,
  isMembershipsPath,
  isPracticePath,
  isUpcomingPath,
  isPushTokenPath,
  isVenueFinderPath,
  isVenuePath,
  limitsFromEnv,
  pushOn,
  pushTokensOn,
  senderFromEnv,
  signInEmailAuthFromEnv,
  staffAuthFromEnv,
  STRIPE_WEBHOOK_SECRET_VARIABLE,
  type AccessDeps,
  type AccountDeps,
  type Deps,
  type LeagueDeps,
  type MembershipsDeps,
  type PracticeDeps,
  type UpcomingDeps,
  type PushTokenDeps,
  type VenueDeps,
} from "@runout/api/server";
import { connectionFromEnv, membershipsStoreFromEnv, rankingsStoreFromEnv } from "@runout/db/server";
import { apiStore, upcomingDeps } from "../server-deps";
import { leagueStoreOver } from "@runout/db/league";
import { pushStoreOver } from "@runout/db/push";

const deps: Deps = {
  // One store per server instance, shared with the /events page's server render (app/api/v1/server-deps.ts).
  store: apiStore(),
  limits: limitsFromEnv(),
  // Method, route pattern, status, time, request id and event id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

const practice: PracticeDeps = {
  store: deps.store,
  limits: deps.limits,
  auth: staffAuthFromEnv(),
  // Method, route pattern, status, time and request id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: deps.report,
};

// Leagues (docs/specs/leagues.md): their own handler, same limits and reporting.
const connection = deps.store ? connectionFromEnv() : null;
const leagueDeps: LeagueDeps = {
  store: deps.store,
  league: connection ? leagueStoreOver(connection) : null,
  limits: deps.limits,
  // Supabase sign-in, for "my leagues" (GET /api/v1/leagues/me). Without it only that route answers use-legacy.
  auth: staffAuthFromEnv(),
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// The accounts routes (/api/v1/account, /api/v1/admin) also need the sign-in
// keys (RUNOUT_SUPABASE_URL): without them they answer use-legacy.
const accountDeps: AccountDeps = {
  store: deps.store,
  limits: deps.limits,
  auth: staffAuthFromEnv(),
  // Download my data's rating history is worked out from every rated match.
  ratings: rankingsStoreFromEnv(),
  // Changing the sign-in email goes to Supabase Auth's own flow (decision 0042) with the
  // person's token, the project URL and its publishable key; without them it answers use-legacy.
  signInEmail: signInEmailAuthFromEnv(),
  // Method, route pattern, status, time and request id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// The memberships routes (/api/v1/memberships): plans, joining, member prices,
// the staff's member list and Stripe's webhook. Stripe in TEST MODE ONLY:
// billingFromEnv gives no billing for a missing or live STRIPE_SECRET_KEY, and
// the webhook answers unavailable without STRIPE_WEBHOOK_SECRET.
const membershipDeps: MembershipsDeps = {
  store: membershipsStoreFromEnv(),
  billing: billingFromEnv(),
  webhookSecret: process.env[STRIPE_WEBHOOK_SECRET_VARIABLE] || null,
  limits: deps.limits,
  auth: accountDeps.auth,
  // Method, route pattern, status, time and request id, or a webhook note with no ids.
  log: (line) => console.log(JSON.stringify({ api: line })),
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

// Deleting an account first cancels its memberships' Stripe subscriptions
// (test mode), so nobody is billed for an account that is gone. If Stripe
// can't be reached, the account is kept and the player is asked to try again.
accountDeps.beforeDelete = (userId) => endMembershipsOf(membershipDeps, userId);

// Device access (/api/v1/access, migration 0232): linking what an account makes, and getting a
// director's, operator's or captain's powers back on a new device. Same keys as the accounts routes.
const accessDeps: AccessDeps = accountDeps;

// The venue staff routes (/api/v1/venues, /api/v1/invites): the account pages
// manage a venue's staff with the same sign-in. Same keys as the accounts routes.
const venueDeps: VenueDeps = accountDeps;

// Push notifications (PH8): only with RUNOUT_PUSH=on and a database. The
// notifier's errors are reported by code only: never a token, code or id.
const sender = senderFromEnv();
const pushStore = pushOn() && connection ? pushStoreOver(connection) : null;
if (pushStore && sender) {
  deps.notify = createNotifier({
    push: pushStore,
    sender,
    report: (e) => {
      const raw = (e as { code?: unknown } | null)?.code;
      const code = typeof raw === "string" ? raw : "";
      Sentry.captureMessage(`api push: internal${code ? ` ${code}` : ""}`, { level: "error", tags: { route: "push", kind: "internal", code: code || "none" } });
    },
  });
  deps.defer = (work) => after(work);
}
const pushDeps: PushTokenDeps = {
  store: deps.store,
  push: pushStore,
  tokensOn: pushTokensOn(),
  limits: deps.limits,
  log: deps.log,
  report: deps.report,
};

// The venue finder routes (/api/v1/finder, /api/v1/venue-profiles): public
// reads work without the sign-in keys; changes need them.
// Upcoming events across halls (/api/v1/events/upcoming) is asked first: the
// events routes would read "upcoming" as an event id.
// Its dependencies are shared with the /events page, which draws a city search on the server.
const upcoming: UpcomingDeps = upcomingDeps();
const route = (request: Request) => {
  const path = new URL(request.url).pathname;
  if (isUpcomingPath(path)) return handleUpcoming(request, upcoming);
  if (isMembershipsPath(path)) return handleMemberships(request, membershipDeps);
  if (isLeaguePath(path)) return handleLeague(request, leagueDeps);
  if (isAccessPath(path)) return handleAccess(request, accessDeps);
  if (isAccountPath(path)) return handleAccount(request, accountDeps);
  if (isVenuePath(path)) return handleVenue(request, venueDeps);
  if (isVenueFinderPath(path)) return handleVenueFinder(request, accountDeps);
  if (isPracticePath(path)) return handlePractice(request, practice);
  // Before handle(): its event routes would read /signups/push-token as a registration id.
  if (isPushTokenPath(path)) return handlePushToken(request, pushDeps);
  return handle(request, deps);
};

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
