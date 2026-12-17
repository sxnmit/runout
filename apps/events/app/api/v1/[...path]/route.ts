// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL (or with one that is not a valid
// connection string), or without RUNOUT_LIMITS_SECRET (the request limits'
// secret), every route answers use-legacy and the app saves and loads the old
// way; loading this file never throws and never logs either value.

import * as Sentry from "@sentry/nextjs";
import {
  billingFromEnv,
  endMembershipsOf,
  handle,
  handleAccount,
  handleMemberships,
  isAccountPath,
  isMembershipsPath,
  limitsFromEnv,
  staffAuthFromEnv,
  STRIPE_WEBHOOK_SECRET_VARIABLE,
  type AccountDeps,
  type Deps,
  type MembershipsDeps,
} from "@runout/api/server";
import { membershipsStoreFromEnv, storeFromEnv } from "@runout/db/server";

const deps: Deps = {
  store: storeFromEnv(),
  limits: limitsFromEnv(),
  // Method, route pattern, status, time, request id and event id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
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

const route = (request: Request) => {
  const path = new URL(request.url).pathname;
  if (isMembershipsPath(path)) return handleMemberships(request, membershipDeps);
  return isAccountPath(path) ? handleAccount(request, accountDeps) : handle(request, deps);
};

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
