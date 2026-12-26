// Server code for the /api/v1 routes, kept here with them (app/api is server only; lint lets
// only this folder import @runout/api/server and @runout/db/server):
// - the routes' database store, made once per server instance;
// - GET /api/v1/events/upcoming's dependencies, shared by the route and the /events page;
// - upcomingForPage, the /events page's server render of a city search. It hands the route
//   handler itself a request as the visitor (@runout/api/upcoming-client's visitorRequest:
//   only the visitor's address headers, so the same per-address limit counts them, and no
//   cookie or sign-in). So the page gets exactly what the browser would, through the same
//   checks, with no rule of its own.
// @runout/db/server imports `server-only`: a client component that imported this file would
// fail the build.

import * as Sentry from "@sentry/nextjs";
import { handleUpcoming, limitsFromEnv, type UpcomingDeps } from "@runout/api/server";
import { readUpcoming, visitorRequest, type UpcomingCall } from "@runout/api/upcoming-client";
import { storeFromEnv, type Store } from "@runout/db/server";

const STORE = Symbol.for("runout.events.api-store");
const UPCOMING = Symbol.for("runout.events.upcoming-deps");
type Shared = { [STORE]?: Store | null; [UPCOMING]?: UpcomingDeps };
const shared = globalThis as Shared;

/** The routes' store from RUNOUT_DATABASE_URL, made once per server instance; null without it. */
export function apiStore(): Store | null {
  if (!(STORE in shared)) shared[STORE] = storeFromEnv();
  return shared[STORE] ?? null;
}

/** Method, route pattern, status, time and request id only: never a query, which can hold a location. */
const log = (line: unknown) => console.log(JSON.stringify({ api: line }));

/** A fixed kind and the error's code only: its message could quote stored data. */
const report = ({ requestId, route, kind, code }: { requestId: string; route: string; kind: string; code: string }) =>
  Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } });

/** GET /api/v1/events/upcoming's dependencies, the same for the route and the page's server render. */
export function upcomingDeps(): UpcomingDeps {
  shared[UPCOMING] ??= { store: apiStore(), limits: limitsFromEnv(), log, report };
  return shared[UPCOMING];
}

/** The /events page's city search, read on the server as the visitor. Never throws. */
export async function upcomingForPage(city: string, days: number, now: number, incoming: Headers): Promise<UpcomingCall> {
  return readUpcoming(await handleUpcoming(visitorRequest(city, days, now, incoming), upcomingDeps()));
}
