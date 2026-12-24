// The one line "Events I run on this phone" shows after an event leaves this phone from the
// manage screen ("<name> was deleted." / "<name> was removed from this phone."), as the web's
// FLASH. Kept in memory only and shown once: it never goes in an address, so a link can't set it.

let line: string | null = null;

/** Called by the manage screen just before it goes back to the list. */
export function sayOnList(text: string): void {
  line = text;
}

/** The waiting line, or null. Reading doesn't clear it; forgetLine does, once the list has shown it. */
export function waitingLine(): string | null {
  return line;
}

export function forgetLine(): void {
  line = null;
}
