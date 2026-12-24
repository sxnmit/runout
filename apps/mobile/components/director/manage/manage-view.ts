// DMS6 manage screen, without React: what a director can do to an event as a whole (cancel and
// reopen, end a lives tournament early, take it off this phone, delete it for everyone), the
// question each one asks first, and the step each applies. Pure and plain .ts so Node tests load
// it. The rules are the domain's (cancelTournament, reopenEvent, endEarly, splitPrize, payouts,
// confirmsDelete, REASON_MAX); the words are the web's (apps/events/components/event-actions.tsx
// EventActions and CancelledBanner, director.tsx endPreviewOf, ui.tsx namesList).
// Contract: apps/mobile/tests/dms6-contract.md, "components/director/manage/manage-view.ts".

import type { Saved } from "@runout/domain/director/save-state";
import { alive, cancelTournament, endEarly, payouts, splitPrize, type Tournament } from "@runout/domain/engine";
import { REASON_MAX, confirmsDelete, reopenEvent, type Cancelled } from "@runout/domain/lifecycle";
import type { DirectorStore } from "../../../lib/director/store.ts";

/** "Ann", "Ann and Bo", "Ann, Bo and Cy" (the web's ui.tsx namesList). */
const namesList = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The heading over the menu, as the web's "This event" section. */
export const MENU_LABEL = "This event";

/** One button on the manage screen, in the web's order. `href` is set only for Finish (DMS5's screen). */
export type MenuItem = {
  id: "reopen" | "finish" | "end" | "cancel" | "remove" | "delete";
  label: string;
  href: string | null;
  /** One quiet line under the label on what it does; the full question still comes before anything happens. */
  detail?: string;
  /** Drawn in danger text (Delete the event, as the web). */
  danger: boolean;
};

/** The line under a menu row (the team event's menu uses the same words). */
export const menuDetail = (id: MenuItem["id"]): string => DETAIL[id];

/** The line under each menu row. Plain copy: the question each row opens has the full words. */
const DETAIL: Record<MenuItem["id"], string> = {
  reopen: "Back on for players, as it was before you cancelled.",
  finish: "Name the winner and close it out.",
  end: "Stop now. The players still in share first.",
  cancel: "Players see it's cancelled. Nothing is deleted.",
  remove: "Takes it off this phone. The next step says what stays online.",
  delete: "Gone for everyone, sign-ups too. Can't be undone.",
};

/** The web's menu: Reopen when cancelled; else Finish and End early while running, Cancel unless done. Then Remove and Delete. */
export function manageMenu(t: Tournament): MenuItem[] {
  const item = (id: MenuItem["id"], label: string, href: string | null = null, danger = false): MenuItem => ({ id, label, detail: DETAIL[id], href, danger });
  const menu: MenuItem[] = [];
  if (t.cancelled) menu.push(item("reopen", "Reopen the event"));
  else {
    if (t.status === "running") {
      menu.push(item("finish", "Finish the tournament", `/director/${encodeURIComponent(t.id)}/finish`));
      if (endPreview(t)) menu.push(item("end", "End early"));
    }
    if (t.status !== "done") menu.push(item("cancel", "Cancel the event"));
  }
  menu.push(item("remove", "Remove from this phone"), item("delete", "Delete the event", null, true));
  return menu;
}

/** Which question the screen opens with. */
export type Question = "menu" | "cancel" | "end" | "remove" | "delete";

/** `ask` is the route's ?ask= value: "end" (from the left-running banner) opens End early when it can be ended; anything else the menu. */
export function startQuestion(t: Tournament, ask: string | string[] | undefined): Question {
  return ask === "end" && endPreview(t) ? "end" : "menu";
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
  return {
    heading: `Cancel ${t.name}?`,
    text: "Players see that it's cancelled on the live page, the board and the sign-up page, and sign-ups close. Nothing is deleted, and you can reopen it.",
    reasonLabel: "Reason, shown to players (optional)",
    reasonPlaceholder: "Venue lost power",
    reasonMax: REASON_MAX,
    confirm: "Yes, cancel it",
    keep: "Keep it",
  };
}

/** The lives cancel the web applies: cancelTournament (a finished event is refused with its words). */
export function cancelStep(reason: string): (t: Tournament) => Tournament {
  return (t) => cancelTournament(t, reason);
}

/** reopenEvent. */
export function reopenStep(): (t: Tournament) => Tournament {
  return (t) => reopenEvent(t);
}

/** What the shell shows above every tab while the event is called off; null when it isn't. */
export type CancelledBanner = { title: string; text: string; reopen: string };

export function cancelledBanner(t: { cancelled?: Cancelled | null }): CancelledBanner | null {
  if (!t.cancelled) return null;
  const why = t.cancelled.reason ? `: \u201c${t.cancelled.reason}\u201d` : "";
  return {
    title: "Cancelled",
    text: `Players see that it's cancelled${why}. Sign-ups are closed and play is paused until you reopen it.`,
    reopen: "Reopen the event",
  };
}

// End early

/** The web's EndPreview: who shares first place, the prize, each share and what doesn't split. */
export type EndPreview = { names: string[]; prize: number; each: number; leftover: number };

/** The web's endPreviewOf: null unless running and not cancelled. */
export function endPreview(t: Tournament): EndPreview | null {
  if (t.status !== "running" || t.cancelled) return null;
  const { prize } = payouts(t);
  const { players, each, leftover } = splitPrize(prize, alive(t));
  return { names: players.map((p) => p.name), prize, each, leftover };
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
  const { names, prize, each, leftover } = preview;
  return {
    heading: `End ${t.name} now?`,
    shareLine: `The ${names.length} players still in share first place: ${namesList(names)}. Matches still on a table or waiting aren't played.`,
    eachLabel: "Each gets",
    each: `$${each}`,
    splitLine: `$${prize} prize split ${names.length} ways.${leftover > 0 ? ` $${leftover} doesn't split evenly. Settle it with them yourself.` : ""}`,
    reasonLabel: "Reason, shown to players (optional)",
    confirm: "End it now",
    keep: "Keep playing",
    undoNote: "Undo takes it back if you tap this by mistake.",
  };
}

/** endEarly with the reason. */
export function endStep(reason: string): (t: Tournament) => Tournament {
  return (t) => endEarly(t, reason);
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
  const onlyHere = (saved.rev ?? 0) <= 0;
  return {
    heading: `Remove ${saved.t.name} from this phone?`,
    onlyHere,
    lines: onlyHere
      ? []
      : ["It stays online: players' links keep working, and the director link opens it again on any phone. Copy that link first if you don't have it."],
    warnings: onlyHere
      ? ["This event is only on this phone. Removing it here loses it for good."]
      : saved.unsent
        ? ["Your latest changes haven't reached the server yet. Removing it now loses them."]
        : [],
    offerLink: !onlyHere,
    confirm: "Remove from this phone",
    keep: "Keep it",
  };
}

/** The web's line after a remove: "<name> was removed from this phone." */
export function removedLine(name: string): string {
  return `${name} was removed from this phone.`;
}

/** Takes the event off this phone (DMS1's store.remove: copy, key, list line, Still playing) and answers removedLine. Sends nothing. */
export async function removeHere(deps: { store: DirectorStore }, id: string): Promise<string> {
  const saved = await deps.store.load(id);
  await deps.store.remove(id);
  return removedLine(saved?.t.name ?? "The event");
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
  const { t } = saved;
  const onlyHere = (saved.rev ?? 0) <= 0;
  const moneyHeld = payouts(t).collected;
  const notes: string[] = [];
  if (saved.unsent && !onlyHere) notes.push("Changes not sent yet are deleted with it.");
  if (!t.cancelled && t.status !== "done") notes.push("If you might run it later, cancel it instead.");
  return {
    heading: `Delete ${t.name} for everyone?`,
    text: "This takes down the live page, the board and the sign-up link, and deletes every sign-up with the names, phone numbers and emails players gave. It can't be undone.",
    warnings: moneyHeld > 0 ? [`You've recorded $${moneyHeld} taken. Runout doesn't refund anyone, so settle that with players yourself.`] : [],
    notes,
    confirmLabel: `Type the event name to confirm: ${t.name}`,
    ready: confirmsDelete(t.name, typed),
    button: "Delete forever",
    busyButton: "Deleting",
    keep: "Keep it",
  };
}
