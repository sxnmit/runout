// Which player this phone follows in each event. Kept on the phone only (the device store),
// as the web keeps it in the browser: the choice is nobody else's business and never sent.
// Pure (the store is passed in) so tests run it with a stand-in.

import type { KeyStore } from "../../lib/session-store.ts";

/** Secure store keys allow only letters, digits, ".", "-" and "_". Event ids are a-z and 0-9. */
export const followKey = (eventId: string) => `runout_follow.${eventId.replace(/[^A-Za-z0-9._-]/g, "_")}`;

// Player ids are short random strings (engine uid); anything else is not one we saved.
const PLAYER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function followStore(store: KeyStore) {
  return {
    async get(eventId: string): Promise<string | null> {
      try {
        const raw = await store.getItemAsync(followKey(eventId));
        return raw && PLAYER_ID.test(raw) ? raw : null;
      } catch {
        // A store that can't be read means following nobody, not a broken screen.
        return null;
      }
    },
    async set(eventId: string, playerId: string | null): Promise<void> {
      try {
        if (playerId && PLAYER_ID.test(playerId)) await store.setItemAsync(followKey(eventId), playerId);
        else await store.deleteItemAsync(followKey(eventId));
      } catch {
        // The choice still holds on screen for this visit; only remembering it failed.
      }
    },
  };
}
