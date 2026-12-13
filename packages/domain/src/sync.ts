// Rules for following an event that another device changes. Every format's
// copy carries updatedAt, so these work for lives tournaments and team events.

/**
 * Whether a copy that just arrived should replace the one already seen. Only
 * ever move forwards, so a slow reply cannot put an older state back on screen.
 */
export function isNewer(next: { updatedAt: number }, seen: { updatedAt: number } | null): boolean {
  return seen === null || next.updatedAt > seen.updatedAt;
}
