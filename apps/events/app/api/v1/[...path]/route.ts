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
// use-legacy and nothing is sent.

import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import {
  billingFromEnv,
  createNotifier,
  endMembershipsOf,
  handle,
  handleAccount,
  handleLeague,
  handleMemberships,
  handlePractice,
  handlePushToken,
  handleVenue,
  handleUpcoming,
  handleVenueFinder,
  handleVenueFloor,
  handleVenueMenu,
  handleVenuePos,
  isAccountPath,
  isLeaguePath,
  isMembershipsPath,
  isPracticePath,
  isUpcomingPath,
  isPushTokenPath,
  isVenueFinderPath,
  isVenueFloorPath,
  isVenueMenuPath,
  isVenuePath,
  isVenuePosPath,
  limitsFromEnv,
  pushOn,
  senderFromEnv,
  staffAuthFromEnv,
  STRIPE_WEBHOOK_SECRET_VARIABLE,
  type AccountDeps,
  type Deps,
  type LeagueDeps,
  type MembershipsDeps,
  type PracticeDeps,
  type UpcomingDeps,
  type PushTokenDeps,
  type VenueDeps,
} from "@runout/api/server";
import { connectionFromEnv, membershipsStoreFromEnv, storeFromEnv } from "@runout/db/server";
import { leagueStoreOver } from "@runout/db/league";
import { pushStoreOver } from "@runout/db/push";

const deps: Deps = {
  store: storeFromEnv(),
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

// The venue staff routes (/api/v1/venues, /api/v1/invites): the account pages
// manage a venue's staff with the same sign-in. Same keys as the accounts routes.
// The floor (POS1: /api/v1/venues/:venueId/floor, tables, rates, table-time,
// tabs) goes to handleVenueFloor with the same dependencies, as in the venue
// app, so the phone (which calls /api/v1 here) reaches it; isVenueFloorPath is
// asked first, since every floor address also starts with /api/v1/venues. The
// menu and the lines on a tab (POS3: /menu, /tabs/:tabId/lines) go to
// handleVenueMenu the same way, asked before both. The cash checkout and
// receipts (POS4: /tabs/:tabId/checkout, /payments/:paymentId) go to
// handleVenuePos the same way, asked first.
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
  limits: deps.limits,
  log: deps.log,
  report: deps.report,
};

// The venue finder routes (/api/v1/finder, /api/v1/venue-profiles): public
// reads work without the sign-in keys; changes need them.
// Upcoming events across halls (/api/v1/events/upcoming) is asked first: the
// events routes would read "upcoming" as an event id.
const upcomingDeps: UpcomingDeps = { store: deps.store, limits: deps.limits, log: accountDeps.log, report: accountDeps.report };
const route = (request: Request) => {
  const path = new URL(request.url).pathname;
  if (isUpcomingPath(path)) return handleUpcoming(request, upcomingDeps);
  if (isMembershipsPath(path)) return handleMemberships(request, membershipDeps);
  if (isLeaguePath(path)) return handleLeague(request, leagueDeps);
  if (isAccountPath(path)) return handleAccount(request, accountDeps);
  if (isVenuePosPath(path)) return handleVenuePos(request, venueDeps);
  if (isVenueMenuPath(path)) return handleVenueMenu(request, venueDeps);
  if (isVenueFloorPath(path)) return handleVenueFloor(request, venueDeps);
  if (isVenuePath(path)) return handleVenue(request, venueDeps);
  if (isVenueFinderPath(path)) return handleVenueFinder(request, accountDeps);
  if (isPracticePath(path)) return handlePractice(request, practice);
  // Before handle(): its event routes would read /signups/push-token as a registration id.
  if (isPushTokenPath(path)) return handlePushToken(request, pushDeps);
  return handle(request, deps);
};

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
