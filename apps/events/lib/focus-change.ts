// Where the keyboard focus goes after a change to the whole event goes
// through (cancel, reopen, end early, finish). The button that was pressed is
// gone by then, and focus would drop to the top of the page with nothing read
// out. It goes to the banner that says what happened, or, when the change
// leaves no banner (a reopen), to the screen's heading. Focusing scrolls the
// target into view, so the director also sees what changed.

/** On a banner that says what state the event is in (cancelled, ended early, the result). */
export const STATE_BANNER = "event-state";
/** On the heading at the top of a director screen. */
export const SCREEN_HEADING = "event-heading";

type Doc = { querySelector: (selector: string) => { focus: () => void } | null };

/** The element to focus in `doc`: the state banner first, else the heading. */
export function focusTarget(doc: Doc) {
  return doc.querySelector(`[data-focus="${STATE_BANNER}"]`) ?? doc.querySelector(`[data-focus="${SCREEN_HEADING}"]`);
}

/**
 * Focus what changed once React has drawn the change. A click's state update
 * is drawn before the next frame, so one frame is enough.
 */
export function focusWhatChanged(doc: Doc = document, nextFrame: (fn: () => void) => void = (fn) => requestAnimationFrame(fn)) {
  nextFrame(() => focusTarget(doc)?.focus());
}
