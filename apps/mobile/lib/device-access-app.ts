// lib/device-access.ts's deps on this phone: the app's api (with the sign-in token), the
// director store and server (lib/director/device.ts), and the league codes (secure store).

import { appLeagueDeps } from "@/components/leagues/app-deps";
import { api } from "./api.ts";
import { copyStore, director } from "./director/device.ts";
import { openWithKey } from "./director/events-here.ts";
import { autoLink, markMadeHere, type PhoneAccessDeps } from "./device-access.ts";

export function phoneAccessDeps(): PhoneAccessDeps {
  const { store, server } = director();
  const codes = appLeagueDeps().codes;
  return {
    api,
    notes: copyStore(),
    async events() {
      const out: { id: string; name: string; key: string; rev: number }[] = [];
      for (const row of await store.list()) {
        const saved = await store.load(row.id);
        if (saved) out.push({ id: row.id, name: row.name, key: saved.key, rev: typeof saved.rev === "number" ? saved.rev : 0 });
      }
      return out;
    },
    keepEvent: async (id, key) => (await openWithKey({ store, server }, id, key)).ok,
    teams: {
      list: async () => (await codes.list()).map((c) => ({ teamId: c.teamId, leagueId: c.leagueId, seasonId: c.seasonId, teamName: c.teamName, captainCode: c.captainCode })),
      async putCaptain(t) {
        const old = await codes.get(t.teamId);
        await codes.put({ ...(old ?? {}), leagueId: t.leagueId, seasonId: t.seasonId, teamId: t.teamId, teamName: t.teamName, role: "captain", captainCode: t.captainCode, at: new Date().toISOString() });
      },
    },
  };
}

/** Notes that this phone made the event (create screens). */
export const madeHere = (eventId: string) => markMadeHere(copyStore(), eventId);

/** Links an event this phone made, once the server has it. Quiet; never throws. */
export function linkSoon(eventId: string): void {
  void autoLink(phoneAccessDeps(), eventId).catch(() => 0);
}
