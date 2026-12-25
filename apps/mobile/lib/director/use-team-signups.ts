// DMS8 the hook behind the team event's Sign-ups tab (contract: apps/mobile/tests/dms8-contract.md,
// part B): createTeamSignupsController on createTeamSignupServer (the app's database, the same
// functions the web calls) with the open event's key, and createPoller every TEAM_SIGNUPS_POLL_MS
// while the app is in the foreground (AppState), as the web's useTeamRequests. The team shell
// (app/director/team/[id]/_layout.tsx) calls it once, so the tab bar's count stays current on every
// tab. The request list (captains' phones and emails) lives in this hook's memory only.

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { TeamSignupInput } from "@runout/domain/team-signup";
import type { TeamEvent } from "@runout/domain/teams";
import { apiBaseFromEnv } from "../api.ts";
import { configFromEnv } from "../public-event.ts";
import { createTeamSignupServer } from "../team-signup-server.ts";
import { createPoller } from "./signups.ts";
import {
  TEAM_SIGNUPS_POLL_MS,
  TEAM_SIGNUP_WORDS,
  createTeamSignupsController,
  type TeamApply,
  type TeamChange,
  type TeamSignupsController,
  type TeamSignupsState,
} from "./team-signups.ts";

export type TeamSignups = {
  /** False while there is no key to read with (no event, or its first save hasn't landed). */
  ready: boolean;
  state: TeamSignupsState;
  refresh: () => Promise<unknown>;
  toggle: () => Promise<TeamChange>;
  add: (e: TeamEvent, requestId: string, apply: TeamApply) => Promise<TeamChange>;
  decline: (requestId: string) => Promise<TeamChange>;
  restore: (e: TeamEvent, requestId: string) => Promise<TeamChange>;
  edit: (requestId: string, team: TeamSignupInput) => Promise<TeamChange>;
};

const EMPTY: TeamSignupsState = { admin: null, problem: null, notDirector: false, busy: null };
const NO_KEY: TeamChange = { ok: false, reason: "loading", message: TEAM_SIGNUP_WORDS.loading };

export function useTeamSignups(id: string, key: string | null): TeamSignups {
  // One controller per event and key. A new key (the director link opened again) starts fresh. The
  // shell passes null until the event's first save lands (teamSignupsKey), so the first read never
  // meets a server that doesn't know the key yet.
  const controller: TeamSignupsController | null = useMemo(
    () => (id && key ? createTeamSignupsController({ id, key, server: createTeamSignupServer({ config: configFromEnv(), origin: apiBaseFromEnv() }) }) : null),
    [id, key],
  );
  const subscribe = useCallback((listener: () => void) => (controller ? controller.subscribe(listener) : () => undefined), [controller]);
  const state = useSyncExternalStore(subscribe, () => controller?.state() ?? EMPTY);

  // Reads while the app is in the foreground; none in the background.
  useEffect(() => {
    if (!controller) return;
    const poller = createPoller({ every: TEAM_SIGNUPS_POLL_MS, run: () => controller.refresh() });
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") poller.start();
    const app = AppState.addEventListener("change", (next) => (next === "active" ? poller.start() : poller.stop()));
    return () => {
      app.remove();
      poller.stop();
    };
  }, [controller]);

  // Stable per controller, so a screen can read the list when it opens without reading it on every render.
  const actions = useMemo(
    () => ({
      refresh: () => (controller ? controller.refresh() : Promise.resolve("skipped")),
      toggle: () => (controller ? controller.toggle() : Promise.resolve(NO_KEY)),
      add: (e: TeamEvent, requestId: string, apply: TeamApply) => (controller ? controller.add(e, requestId, apply) : Promise.resolve(NO_KEY)),
      decline: (requestId: string) => (controller ? controller.decline(requestId) : Promise.resolve(NO_KEY)),
      restore: (e: TeamEvent, requestId: string) => (controller ? controller.restore(e, requestId) : Promise.resolve(NO_KEY)),
      edit: (requestId: string, team: TeamSignupInput) => (controller ? controller.edit(requestId, team) : Promise.resolve(NO_KEY)),
    }),
    [controller],
  );
  return { ready: controller !== null, state, ...actions };
}
