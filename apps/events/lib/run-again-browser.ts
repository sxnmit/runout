"use client";

// The real calls for lib/run-again.ts in this browser.

import { membershipClient } from "@runout/api/membership-client";
import { toPublic as lifeToPublic, type Tournament } from "@runout/domain/engine";
import { isTeamEvent, type AgainEvent } from "@runout/domain/director/run-again";
import { secureRandom } from "@runout/domain/random";
import { toPublic as teamToPublic } from "@runout/domain/teams";
import { accessToken, authClient } from "./auth.ts";
import { linkSoon, madeHere } from "./device-access-browser.ts";
import { fetchSignupInfo, fetchTeamSignupInfo, saveSignup, saveTeamSignup } from "./signup-api.ts";
import { loadLocal, newKey, newSaveId, pushCloud, saveLocal } from "./store.ts";
import type { WebCopy, WebDeps } from "./run-again.ts";

export function browserRunAgainDeps(): WebDeps {
  return {
    fetchSignupInfo,
    fetchTeamSignupInfo,
    saveSignup,
    saveTeamSignup,
    eventPrice: (id, cents) => membershipClient(null).eventPrice(id, cents),
    setEventVenue: (token, id, venueId, key) => membershipClient(token).setEventVenue(id, venueId, key),
    token: async () => {
      const auth = authClient();
      return auth ? accessToken(auth.auth) : null;
    },
    loadLocal: (id) => loadLocal<AgainEvent>(id) as WebCopy | null,
    saveLocal: (copy) => saveLocal<AgainEvent>(copy),
    madeHere: (id) => madeHere("event", id),
    linkSoon: (id, key) => linkSoon("event", id, key),
    pushCloud: (state, key, priv, baseRev, saveId) => pushCloud(state as AgainEvent, key, priv, baseRev, saveId),
    publish: (e) => (isTeamEvent(e) ? teamToPublic(e) : lifeToPublic(e as Tournament)),
    rng: secureRandom,
    newKey,
    newSaveId,
  };
}
