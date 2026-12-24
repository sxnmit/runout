// Which player this device follows on an event's live view. Kept in this
// browser only, one entry per event, and never sent anywhere: the live view
// works out the card from the public copy it already has.

const key = (eventId: string) => `runout:follow:${eventId}`;

export function loadFollowed(eventId: string): string | null {
  try {
    const raw = localStorage.getItem(key(eventId));
    return raw && raw.length <= 64 ? raw : null;
  } catch {
    return null;
  }
}

/** Saves the followed player, or forgets it with null. A browser that refuses storage just doesn't remember. */
export function saveFollowed(eventId: string, playerId: string | null): void {
  try {
    if (playerId) localStorage.setItem(key(eventId), playerId);
    else localStorage.removeItem(key(eventId));
  } catch {
    // Private mode or full storage: following still works until the page closes.
  }
}
