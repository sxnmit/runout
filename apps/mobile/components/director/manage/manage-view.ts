// DMS6 manage screen, without React: what a director can do to an event as a whole (cancel and
// reopen, end a lives tournament early, take it off this phone, delete it for everyone), the
// question each one asks first, and the step each applies. Pure and plain .ts so Node tests load
// it. The rules are the domain's (cancelTournament, reopenEvent, endEarly, splitPrize, payouts,
// confirmsDelete, REASON_MAX); the words are the web's (apps/events/components/event-actions.tsx
// EventActions and CancelledBanner, director.tsx endPreviewOf, ui.tsx namesList).
// Contract: apps/mobile/tests/dms6-contract.md, "components/director/manage/manage-view.ts".
// DMS6 test-first stub: the Builder fills these in.

import type { Saved } from "@runout/domain/director/save-state";
import type { Tournament } from "@runout/domain/engine";
import type { Cancelled } from "@runout/domain/lifecycle";
import type { DirectorStore } from "../../../lib/director/store.ts";

const notBuilt = (name: string): never => {
  throw new Error(`DMS6: ${name} is not built yet`);
};

/** The heading over the menu, as the web's "This event" section. */
export const MENU_LABEL = "";

/** One button on the manage screen, in the web's order. `href` is set only for Finish (DMS5's screen). */
export type MenuItem = {
  id: "reopen" | "finish" | "end" | "cancel" | "remove" | "delete";
  label: string;
  href: string | null;
  /** Drawn as a danger button (Delete the event, as the web). */
  danger: boolean;
};

/** The web's menu: Reopen when cancelled; else Finish and End early while running, Cancel unless done. Then Remove and Delete. */
export function manageMenu(t: Tournament): MenuItem[] {
  void t;
  return notBuilt("manageMenu");
}

/** Which question the screen opens with. */
export type Question = "menu" | "cancel" | "end" | "remove" | "delete";

/** `ask` is the route's ?ask= value: "end" (from the left-running banner) opens End early when it can be ended; anything else the menu. */
export function startQuestion(t: Tournament, ask: string | string[] | undefined): Question {
  void t;
  void ask;
  return notBuilt("startQuestion");
}

// Cancel and reopen

export type CancelQuestion = {
  heading: string;
  text: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  /** REASON_MAX: the field's maxLength. */
  reasonMax: number;
  confirm: string;
  keep: string;
};

export function cancelQuestion(t: Tournament): CancelQuestion {
  void t;
  return notBuilt("cancelQuestion");
}

/** The lives cancel the web applies: cancelTournament (a finished event is refused with its words). */
export function cancelStep(reason: string): (t: Tournament) => Tournament {
  void reason;
  return notBuilt("cancelStep");
}

/** reopenEvent. */
export function reopenStep(): (t: Tournament) => Tournament {
  return notBuilt("reopenStep");
}

/** What the shell shows above every tab while the event is called off; null when it isn't. */
export type CancelledBanner = { title: string; text: string; reopen: string };

export function cancelledBanner(t: { cancelled?: Cancelled | null }): CancelledBanner | null {
  void t;
  return notBuilt("cancelledBanner");
}

// End early

/** The web's EndPreview: who shares first place, the prize, each share and what doesn't split. */
export type EndPreview = { names: string[]; prize: number; each: number; leftover: number };

/** The web's endPreviewOf: null unless running and not cancelled. */
export function endPreview(t: Tournament): EndPreview | null {
  void t;
  return notBuilt("endPreview");
}

export type EndQuestion = {
  heading: string;
  /** "The N players still in share first place: A, B and C. Matches still on a table or waiting aren't played." */
  shareLine: string;
  eachLabel: string;
  /** "$N" */
  each: string;
  /** "$P prize split N ways." plus the leftover sentence when it doesn't split evenly. */
  splitLine: string;
  reasonLabel: string;
  confirm: string;
  keep: string;
  undoNote: string;
};

export function endQuestion(t: Tournament, preview: EndPreview): EndQuestion {
  void t;
  void preview;
  return notBuilt("endQuestion");
}

/** endEarly with the reason. */
export function endStep(reason: string): (t: Tournament) => Tournament {
  void reason;
  return notBuilt("endStep");
}

// Remove from this phone

export type RemoveQuestion = {
  heading: string;
  /** The server never had this event (rev 0): removing it loses it for good. */
  onlyHere: boolean;
  /** Plain lines, in order. */
  lines: string[];
  /** Lines shown as warnings, in order. */
  warnings: string[];
  /** Offer the director link first (the web's Copy director link), only when the event is online. */
  offerLink: boolean;
  confirm: string;
  keep: string;
};

export function removeQuestion(saved: Pick<Saved<Tournament>, "t" | "rev" | "unsent">): RemoveQuestion {
  void saved;
  return notBuilt("removeQuestion");
}

/** The web's line after a remove: "<name> was removed from this phone." */
export function removedLine(name: string): string {
  void name;
  return notBuilt("removedLine");
}

/** Takes the event off this phone (DMS1's store.remove: copy, key, list line, Still playing) and answers removedLine. Sends nothing. */
export async function removeHere(deps: { store: DirectorStore }, id: string): Promise<string> {
  void deps;
  void id;
  return notBuilt("removeHere");
}

// Delete for everyone (the delete itself is lib/director/delete.ts)

export type DeleteQuestion = {
  heading: string;
  text: string;
  warnings: string[];
  notes: string[];
  /** "Type the event name to confirm: <name>" */
  confirmLabel: string;
  /** confirmsDelete(name, typed). */
  ready: boolean;
  button: string;
  busyButton: string;
  keep: string;
};

export function deleteQuestion(saved: Pick<Saved<Tournament>, "t" | "rev" | "unsent">, typed: string): DeleteQuestion {
  void saved;
  void typed;
  return notBuilt("deleteQuestion");
}
