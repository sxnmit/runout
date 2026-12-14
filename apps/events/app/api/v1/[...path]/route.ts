// The /api/v1 routes (docs/decisions/0006-logic-in-repo.md). All logic is in
// @runout/api/server; this file only builds its dependencies from the
// environment. Without RUNOUT_DATABASE_URL every route answers use-legacy and
// the app saves the old way.

import * as Sentry from "@sentry/nextjs";
import { handle, type Deps } from "@runout/api/server";
import { storeFromEnv } from "@runout/db/server";

const deps: Deps = {
  store: storeFromEnv(),
  // Method, route pattern, status, time, request id and event id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // The error's kind only: its message could quote stored data.
  report: ({ requestId, route, name, code }) =>
    Sentry.captureMessage(`api ${route}: ${name}${code ? ` ${code}` : ""}`, { level: "error", tags: { requestId, route } }),
};

const route = (request: Request) => handle(request, deps);

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
