// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md.
// Moved here from apps/events/lib/director-refusal.ts by the Builder (same rules, same words),
// and the web file then imports from @runout/domain/director/refusal.
// How a refusal from a director's sign-up route reads.

export const NOT_DIRECTOR = "This device is not the director of this event.";

/** A refusal in the app's words; `notDirector` tells the screen to stop asking. */
export function refusal(code: string, message: string): { error: string; notDirector: boolean } {
  throw new Error(`DMS1: refusal(${code}, ${message.length}) is not built yet`);
}
