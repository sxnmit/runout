// The venue routes under /api/v1 (logic migration slice 5,
// docs/decisions/0006-logic-in-repo.md): making a venue, changing its
// settings, inviting staff, accepting an invite, changing a member's role and
// removing a member; and the floor (POS1: tables, rates, table time and
// tabs), which isVenueFloorPath picks out for handleVenueFloor; and the menu
// and the lines on a tab (POS3), which isVenueMenuPath picks out for
// handleVenueMenu; and the cash checkout and receipts (POS4), which
// isVenuePosPath picks out for handleVenuePos. All logic is
// in @runout/api/server; this file only builds its dependencies from the
// environment and sends each request to its handler. Without RUNOUT_DATABASE_URL,
// RUNOUT_LIMITS_SECRET or RUNOUT_SUPABASE_URL every route answers use-legacy;
// loading this file never throws and never logs any of them.
//
// The venue app has no sign-in screen yet, so nothing in it calls these routes
// today: a caller sends its own Supabase sign-in token as
// `Authorization: Bearer <token>`, and the server checks it.

import {
  handleVenue,
  handleVenueFloor,
  handleVenueMenu,
  handleVenuePos,
  isVenueFloorPath,
  isVenueMenuPath,
  isVenuePosPath,
  limitsFromEnv,
  staffAuthFromEnv,
  type VenueDeps,
} from "@runout/api/server";
import { storeFromEnv } from "@runout/db/server";

const deps: VenueDeps = {
  store: storeFromEnv(),
  limits: limitsFromEnv(),
  auth: staffAuthFromEnv(),
  // Method, route pattern, status, time, request id and venue id only.
  log: (line) => console.log(JSON.stringify({ api: line })),
  // A fixed kind and the error's code only: its message could quote stored data.
  // The venue app has no error reporting service yet, so this goes to the server log.
  report: ({ requestId, route, kind, code }) => console.error(JSON.stringify({ apiError: { requestId, route, kind, code: code || "none" } })),
};

const route = (request: Request) => {
  const path = new URL(request.url).pathname;
  if (isVenuePosPath(path)) return handleVenuePos(request, deps);
  if (isVenueMenuPath(path)) return handleVenueMenu(request, deps);
  if (isVenueFloorPath(path)) return handleVenueFloor(request, deps);
  return handleVenue(request, deps);
};

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
