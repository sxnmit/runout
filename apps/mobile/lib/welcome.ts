// The welcome shown on the app's first open: how to get into an event (a director's link or
// the QR code at the hall). It shows once per install and never asks for anything, so no
// permission prompt (notifications, camera, location) comes with it.
// Pure (the store is passed in) so tests run it with a stand-in. The screen uses
// `createWelcome(deviceStore())` (lib/device-store.ts).
import type { KeyStore } from "./session-store.ts";

/** A secure store key: letters, digits, ".", "-" and "_" only. */
export const WELCOME_KEY = "runout_welcome.seen";

export function createWelcome(store: KeyStore) {
  return {
    /** True until the welcome has been shown once. A store that fails counts as seen, so it never nags. */
    async due(): Promise<boolean> {
      try {
        return (await store.getItemAsync(WELCOME_KEY)) === null;
      } catch {
        return false;
      }
    },
    /** Called as soon as it shows, so closing the app with it open doesn't show it again. */
    async seen(at: Date = new Date()): Promise<void> {
      try {
        await store.setItemAsync(WELCOME_KEY, at.toISOString());
      } catch {
        // Worst case it shows once more next open.
      }
    },
  };
}
