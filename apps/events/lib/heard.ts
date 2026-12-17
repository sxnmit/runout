// When this device last heard from the database about each event (#255,
// docs/decisions/0021-match-clock.md): the time it asked a question the
// database then answered with a newer copy or with word that its copy is
// current. Kept in memory only, so a reload starts again from not heard.
// The match clock waits for this after a phone wakes before it trusts a copy.

const heard = new Map<string, number>();

/** Notes an answer from the database to a question asked at `askedAt`. Keeps the latest. */
export function noteHeard(eventId: string, askedAt: number): void {
  const was = heard.get(eventId);
  if (was === undefined || askedAt > was) heard.set(eventId, askedAt);
}

/** When this device last asked about the event and got an answer, or null if it hasn't since loading. */
export function lastHeard(eventId: string): number | null {
  return heard.get(eventId) ?? null;
}
