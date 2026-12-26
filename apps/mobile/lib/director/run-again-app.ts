// The phone's real calls for lib/director/run-again.ts.

import { api, apiBaseFromEnv } from "../api.ts";
import { linkSoon, madeHere } from "../device-access-app.ts";
import { configFromEnv } from "../public-event.ts";
import { newKey, newSaveId, secureRandom } from "../random.ts";
import { createTeamSignupServer } from "../team-signup-server.ts";
import { director } from "./device.ts";
import type { PhoneDeps } from "./run-again.ts";
import { createSignupServer } from "./signup-server.ts";

export function appRunAgainDeps(): PhoneDeps {
  const { store, sync } = director();
  const signups = createSignupServer({ origin: apiBaseFromEnv() });
  const team = createTeamSignupServer({ config: configFromEnv(), origin: apiBaseFromEnv() });
  return {
    get: (path, opts) => api.get(path, opts),
    post: (path, body, opts) => api.post(path, body, opts),
    store,
    send: (id) => sync.send(id),
    settings: (request) => signups.settings(request),
    teamInfo: (id) => team.info(id),
    teamOpen: (id, key, open) => team.setOpen(id, key, open),
    madeHere,
    linkSoon,
    rng: secureRandom,
    newKey,
    newSaveId,
  };
}
