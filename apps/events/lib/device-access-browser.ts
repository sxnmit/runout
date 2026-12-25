// lib/device-access.ts's deps in this browser: localStorage, the signed-in session's token, the
// director list (store.ts) and the league keys (leagues/saved.ts).

import { accessClient } from "@runout/api/access-client";
import { accessToken, authClient } from "./auth.ts";
import { fetchEvent, listLocal, loadLocal, saveLocal, type Stored } from "./store.ts";
import { deviceStore, readSaved, saveLeague, saveTeam } from "./leagues/saved.ts";
import { autoLink as link, keepEventCopy, markMadeHere, type Deps, type KV } from "./device-access.ts";
import type { AccessKind } from "@runout/api/access-contract";

const kv = (): KV | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** A client with this session's token; null when nobody is signed in here. */
async function signedInClient() {
  const auth = authClient();
  const token = auth ? await accessToken(auth.auth) : null;
  return token ? accessClient(token) : null;
}

export function browserDeps(): Deps {
  return {
    kv: kv(),
    client: signedInClient,
    held: () => {
      const saved = readSaved(deviceStore());
      return {
        events: listLocal().flatMap((e) => {
          const key = loadLocal(e.id)?.key;
          return typeof key === "string" ? [{ id: e.id, name: e.name, key }] : [];
        }),
        leagues: saved.leagues,
        teams: saved.teams,
      };
    },
    keepEvent: (id, key) =>
      keepEventCopy<Stored>(
        {
          async fetch(eventId, k) {
            const event = await fetchEvent(eventId, k);
            return event ? { t: (event.priv as Stored | null) ?? null, rev: event.rev } : null;
          },
          load: (eventId) => loadLocal<Stored>(eventId),
          save: (saved) => saveLocal<Stored>(saved),
        },
        id,
        key,
      ),
    keepLeague: (l) => saveLeague(deviceStore(), l),
    keepTeam: (t) => saveTeam(deviceStore(), t),
  };
}

/** Links what this browser made to the signed-in account (lib/device-access.ts autoLink). Never throws. */
export function linkSoon(kind: AccessKind, id: string, key: string): void {
  void link(browserDeps(), kind, id, key).catch(() => "later");
}

/** Notes that this browser made it, so linkSoon may link it to the account. */
export const madeHere = (kind: AccessKind, id: string) => markMadeHere(kv(), kind, id);

/** Made here and linked now: a league or team, which the server has from the moment it's made. */
export function madeAndLink(kind: AccessKind, id: string, key: string): void {
  madeHere(kind, id);
  linkSoon(kind, id, key);
}
