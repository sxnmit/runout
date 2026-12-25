// lib/device-access.ts's deps on this phone: the app's api (with the sign-in token), the
// director store and server (lib/director/device.ts), the league codes (secure store), and the
// league operator keys (device keys only, kept for the signed-in account: 0043).

import { appLeagueDeps } from "@/components/leagues/app-deps";
import { operatorKeys, signedInAccount } from "@/components/leagues/operator-app";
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
    account: signedInAccount,
    // The account is the one read before the recovery call (recoverHere), never read again here.
    async keepLeague(l) {
      await operatorKeys().put({ leagueId: l.leagueId, leagueName: l.leagueName, key: l.key, accountId: l.accountId, at: new Date().toISOString() });
      return true;
    },
  };
}

/** Notes that this phone made the event (create screens). */
export const madeHere = (eventId: string) => markMadeHere(copyStore(), eventId);

/** Links an event this phone made, once the server has it. Quiet; never throws. */
export function linkSoon(eventId: string): void {
  void autoLink(phoneAccessDeps(), eventId).catch(() => 0);
}
