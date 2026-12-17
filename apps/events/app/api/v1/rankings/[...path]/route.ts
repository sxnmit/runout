// The rankings routes under /api/v1/rankings (Team C; decision record 0033).
// All logic is in @runout/api/server; this file only builds its dependencies
// from the environment. Without RUNOUT_DATABASE_URL, RUNOUT_LIMITS_SECRET or
// RUNOUT_SUPABASE_URL every route answers use-legacy; loading this file never
// throws and never logs any of them. This folder is more specific than
// ../[...path], so Next.js sends /api/v1/rankings/* here and nothing else.

import * as Sentry from "@sentry/nextjs";
import { handleRankings, limitsFromEnv, staffAuthFromEnv, type RankingsDeps } from "@runout/api/server";
import { rankingsStoreFromEnv } from "@runout/db/server";

const deps: RankingsDeps = {
  store: rankingsStoreFromEnv(),
  limits: limitsFromEnv(),
  auth: staffAuthFromEnv(),
  // Method, route pattern, status, time and request id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
  report: ({ requestId, route, kind, code }) =>
    Sentry.captureMessage(`api ${route}: ${kind}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route, kind, code: code || "none" } }),
};

const route = (request: Request) => handleRankings(request, deps);

export { route as GET, route as POST, route as PATCH };
