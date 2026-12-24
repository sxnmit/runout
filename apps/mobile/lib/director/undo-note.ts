// The line under Undo in the event shell (QA F3): it says what Undo did and goes as soon as the
// event changes again, so it never sits under a later change as if it were about that one.
// Plain .ts with no React Native import, so Node tests load it.

/** What the shell says after Undo took a step back. */
export const UNDONE = "Took back the last change.";

export type UndoNote = { text: string; at: number };

/**
 * The note to keep after Undo. `at` is this phone's clock once Undo has finished; the undo
 * step itself was stamped at or before it (event-core's undo touches the copy with now()).
 */
export const undoNote = (undid: boolean, at: number): UndoNote | null => (undid ? { text: UNDONE, at } : null);

/** The note's words while the copy is still the one Undo left, else null (a later change stamps a newer updatedAt). */
export function undoNoteShown(note: UndoNote | null, copy: { updatedAt: number } | null | undefined): string | null {
  if (!note || !copy) return null;
  return copy.updatedAt <= note.at ? note.text : null;
}
