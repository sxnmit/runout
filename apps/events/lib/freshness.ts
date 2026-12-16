// Whether the public screens are still hearing about the event (D18). The live view and
// the TV board ask for the event every 5 seconds. When that keeps failing they hold on to
// the last copy, so they must stop saying "Live" and say when the last update came in.
// Pure, so it can be tested without a browser.

/** Four missed checks in a row: long enough to ride out one slow answer, short enough to notice. */
export const STALE_AFTER_MS = 20_000;

/** True once no up-to-date copy has arrived for STALE_AFTER_MS. Never before the first copy. */
export function isStale(heardAt: number | null, now: number, staleAfterMs: number = STALE_AFTER_MS): boolean {
  return heardAt != null && now - heardAt >= staleAfterMs;
}

/** "Last update 9:42 p.m." in the device's own time, which on a TV or a phone in the hall is the venue's. */
export function lastUpdateText(heardAt: number, locale?: string): string {
  return `Last update ${new Date(heardAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`;
}
