// How a refusal from a director's sign-up route reads in this app. Pure, so it
// can be tested on its own (tests/director-refusal.test.ts); signup-api.ts
// uses it for the list, the settings and a status change.

export const NOT_DIRECTOR = "This device is not the director of this event.";

/**
 * A refusal in this app's words. A missing or wrong key reads as the old
 * path's "not the director". So does `rate-limited`: on the three director
 * sign-up routes the wrong-key limit is the only limit and the right key is
 * never blocked, so a 429 there always means this device's key is wrong.
 * Without this, a wrong device's Sign-ups tab, which asks every 6 seconds,
 * would trip the limit within a minute and show "Too many wrong director
 * keys" instead.
 *
 * `notDirector` tells the tab to stop asking: the answer will not change
 * until the device has the right key (a reload starts again).
 */
export function refusal(code: string, message: string): { error: string; notDirector: boolean } {
  if (code === "no-key" || code === "wrong-key" || code === "rate-limited") return { error: NOT_DIRECTOR, notDirector: true };
  return { error: message, notDirector: false };
}
