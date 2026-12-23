// DMS7 "This event" for a team event, without React: the web's EventActions as the team director
// wires it (apps/events/components/team-director.tsx): cancel with cancelEvent (any time, even
// with teams paid), reopen, remove from this phone, delete for everyone. No Finish or End early
// (team events have no play yet) and no results export (the web has none for teams).
// Remove and delete themselves reuse DMS6: manage-view's removeHere and lib/director/delete.ts
// deleteEverywhere; the cancelled banner reuses manage-view's cancelledBanner.
// Contract: apps/mobile/tests/dms7-contract.md, "components/director/team/team-manage.ts".
// STUB: test-first commit. Every function throws until the Builder fills it in.

import type { Saved } from "@runout/domain/director/save-state";
import type { TeamEvent } from "@runout/domain/teams";
import type { CancelQuestion, DeleteQuestion, MenuItem, RemoveQuestion } from "../manage/manage-view.ts";
import type { TeamStep } from "./team-view.ts";

const notBuilt = (what: string): never => {
  throw new Error(`DMS7: ${what} is not built yet`);
};

/** Cancelled: Reopen the event. Otherwise Cancel the event. Then Remove from this phone and Delete the event (danger). */
export function teamManageMenu(e: TeamEvent): MenuItem[] {
  void e;
  return notBuilt("teamManageMenu");
}

/** The web's cancel question (the same words as DMS6's cancelQuestion). */
export function teamCancelQuestion(e: TeamEvent): CancelQuestion {
  void e;
  return notBuilt("teamCancelQuestion");
}

/** cancelEvent with the reason, as the web's team director. */
export function teamCancelStep(reason: string): TeamStep {
  void reason;
  return notBuilt("teamCancelStep");
}

/** reopenEvent. */
export function teamReopenStep(): TeamStep {
  return notBuilt("teamReopenStep");
}

/** DMS6's removeQuestion words, for a team event's copy. */
export function teamRemoveQuestion(saved: Pick<Saved<TeamEvent>, "t" | "rev" | "unsent">): RemoveQuestion {
  void saved;
  return notBuilt("teamRemoveQuestion");
}

/** DMS6's deleteQuestion words; money held is money().collected plus heldFromWithdrawn, and "cancel it instead" shows unless cancelled. */
export function teamDeleteQuestion(saved: Pick<Saved<TeamEvent>, "t" | "rev" | "unsent">, typed: string): DeleteQuestion {
  void saved;
  void typed;
  return notBuilt("teamDeleteQuestion");
}
