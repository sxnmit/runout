// DMS7 "This event" for a team event, without React: the web's EventActions as the team director
// wires it (apps/events/components/team-director.tsx): cancel with cancelEvent (any time, even
// with teams paid), reopen, remove from this phone, delete for everyone. No Finish or End early
// (team events have no play yet) and no results export (the web has none for teams).
// Remove and delete themselves reuse DMS6: manage-view's removeHere and lib/director/delete.ts
// deleteEverywhere; the cancelled banner reuses manage-view's cancelledBanner.
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/team-manage.ts".

import type { Saved } from "@runout/domain/director/save-state";
import type { Tournament } from "@runout/domain/engine";
import { cancelEvent, confirmsDelete, reopenEvent } from "@runout/domain/lifecycle";
import { money, type TeamEvent } from "@runout/domain/teams";
import { cancelQuestion, menuDetail, removeQuestion, type CancelQuestion, type DeleteQuestion, type MenuItem, type RemoveQuestion } from "../manage/manage-view.ts";
import type { TeamStep } from "./team-view.ts";

const item = (id: MenuItem["id"], label: string, danger = false): MenuItem => ({ id, label, detail: menuDetail(id), href: null, danger });

/** Cancelled: Reopen the event. Otherwise Cancel the event. Then Remove from this phone and Delete the event (danger). */
export function teamManageMenu(e: TeamEvent): MenuItem[] {
  return [
    e.cancelled ? item("reopen", "Reopen the event") : item("cancel", "Cancel the event"),
    item("remove", "Remove from this phone"),
    item("delete", "Delete the event", true),
  ];
}

/**
 * DMS6's question reads only the event's name, so the team event's name goes in a stand-in
 * and the words stay one copy.
 */
const named = (e: TeamEvent) => ({ name: e.name }) as Tournament;

/** The web's cancel question (the same words as DMS6's cancelQuestion). */
export function teamCancelQuestion(e: TeamEvent): CancelQuestion {
  return cancelQuestion(named(e));
}

/** cancelEvent with the reason, as the web's team director. */
export function teamCancelStep(reason: string): TeamStep {
  return (x) => cancelEvent(x, reason);
}

/** reopenEvent. */
export function teamReopenStep(): TeamStep {
  return (x) => reopenEvent(x);
}

/** DMS6's removeQuestion words, for a team event's copy. */
export function teamRemoveQuestion(saved: Pick<Saved<TeamEvent>, "t" | "rev" | "unsent">): RemoveQuestion {
  return removeQuestion({ t: named(saved.t), rev: saved.rev, unsent: saved.unsent });
}

/** DMS6's deleteQuestion words; money held is money().collected plus heldFromWithdrawn, and "cancel it instead" shows unless cancelled. */
export function teamDeleteQuestion(saved: Pick<Saved<TeamEvent>, "t" | "rev" | "unsent">, typed: string): DeleteQuestion {
  const e = saved.t;
  const onlyHere = (saved.rev ?? 0) <= 0;
  const m = money(e);
  // The web's moneyHeld for a team event: what teams still in paid, and what withdrawn teams left.
  const moneyHeld = m.collected + m.heldFromWithdrawn;
  const notes: string[] = [];
  if (saved.unsent && !onlyHere) notes.push("Changes not sent yet are deleted with it.");
  if (!e.cancelled) notes.push("If you might run it later, cancel it instead.");
  return {
    heading: `Delete ${e.name} for everyone?`,
    text: "This takes down the live page, the board and the sign-up link, and deletes every sign-up with the names, phone numbers and emails players gave. It can't be undone.",
    warnings: moneyHeld > 0 ? [`You've recorded $${moneyHeld} taken. Runout doesn't refund anyone, so settle that with players yourself.`] : [],
    notes,
    confirmLabel: `Type the event name to confirm: ${e.name}`,
    ready: confirmsDelete(e.name, typed),
    button: "Delete forever",
    busyButton: "Deleting",
    keep: "Keep it",
  };
}
