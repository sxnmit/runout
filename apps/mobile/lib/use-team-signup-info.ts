// DMS8 whether a team event takes sign-ups right now, for its page on the phone: the web's
// useTeamSignupInfo (apps/events/lib/use-team-signup.ts) on createTeamSignupServer (the same
// database function the web reads, with the publishable key). Read every TEAM_INFO_POLL_MS while
// the app is in the foreground (AppState). Team names only: no contact is ever in this answer.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { createPoller } from "./director/signups.ts";
import { configFromEnv } from "./public-event.ts";
import { TEAM_INFO_POLL_MS } from "./team-signup.ts";
import { createTeamSignupServer, type TeamSignupInfo } from "./team-signup-server.ts";

/**
 * `info` is undefined until the database has answered (or while it cannot be reached), null when
 * the event has never taken sign-ups. A failed read keeps what is on screen, as the web.
 */
export function useTeamSignupInfo(id: string): { info: TeamSignupInfo | null | undefined; refresh: () => Promise<void> } {
  const server = useMemo(() => createTeamSignupServer({ config: configFromEnv() }), []);
  const [info, setInfo] = useState<TeamSignupInfo | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    if (!id) return;
    const answer = await server.info(id);
    // A blip after the page has loaded should not replace what is on screen.
    if (answer.ok) setInfo(answer.value);
  }, [id, server]);

  useEffect(() => {
    if (!id) return;
    const poller = createPoller({ every: TEAM_INFO_POLL_MS, run: refresh });
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") poller.start();
    const app = AppState.addEventListener("change", (next) => (next === "active" ? poller.start() : poller.stop()));
    return () => {
      app.remove();
      poller.stop();
    };
  }, [id, refresh]);

  return { info, refresh };
}
