// DMS8 the team event's Sign-ups tab (contract: apps/mobile/tests/dms8-contract.md, part B): the
// web's TeamSignupsTab and useTeamRequests (apps/events/components/team-signups.tsx, PR 80) on the
// phone. Open or close team sign-ups, and add, decline or restore the teams that ask. Adding puts
// the team on the event with the domain's addTeam (requestToTeam) through DMS1's apply, then marks
// the request added. The request list (captains' phones and emails) is held in memory only.
// Plain .ts with no React Native or Expo import, so Node runs it.

import { CANCELLED } from "@runout/domain/lifecycle";
import { isOnTeamList, requestToTeam, type TeamRequest, type TeamRequestStatus, type TeamSignupInput } from "@runout/domain/team-signup";
import { addTeam, teamSl, type TeamEvent } from "@runout/domain/teams";
import type { SaveState } from "@runout/domain/director/save-state";
import { NO_SUCH_REQUEST, type TeamCallResult, type TeamSignupAdmin, type TeamSignupServer } from "../team-signup-server.ts";

/** The web's POLL_MS for team requests. */
export const TEAM_SIGNUPS_POLL_MS = 6000;

/** The web's words (apps/events/components/team-signups.tsx and team-director.tsx). */
export const TEAM_SIGNUP_WORDS = {
  label: "Team sign-up",
  // The phone's lives Sign-ups tab says how to close them too (web: "Sign-ups are open").
  open: "Sign-ups are open. Tap to close",
  closed: "Sign-ups are closed. Tap to open",
  share: "Share the sign-up page",
  openHelp: "Captains register from the sign-up page with each player's name and SL. A team you add here waits on its deposit like any other.",
  closedHelp: "While sign-ups are closed, the sign-up page shows your teams and how to register, with no form.",
  privateNote: "Only you see a captain's phone and email.",
  cancelled:
    "This event is cancelled, so the sign-up page takes no new teams and none can be added or restored here. Reopen the event to add teams again.",
  none: "No team has asked yet.",
  /** Teams asked and every one was added or declined. */
  noneWaiting: "No team is waiting.",
  declinedNote: "The captain of a declined team can ask again from the sign-up page. Restore puts a team back in line where it was.",
  add: "Add team",
  decline: "Decline",
  yesDecline: "Yes, decline",
  keep: "Keep it",
  restore: "Restore",
  waitlist: "Waiting list",
  loading: "Loading sign-ups",
  /** A new event whose first save hasn't reached the server: its key can't read team requests yet. */
  saving: "Saving the event...",
  savingHelp: "Team sign-ups show here as soon as it's saved.",
  notSavedHelp: "Team sign-ups show here once the event is saved.",
  sharedWhileClosed: "Sign-ups are closed, so players who open that link can't register yet. Open them in the Sign-ups tab.",
} as const;

/** What a second change says while one is still on its way (its buttons are off on screen too). */
const STILL_SENDING = "The last change is still on its way. Try again in a moment.";

/** "Sign-ups", or "Sign-ups (N)" with N teams asking. */
export function signupsTabLabel(asking: number): string {
  return asking > 0 ? `Sign-ups (${asking})` : "Sign-ups";
}

/** "Decline <team>? The captain can ask again, and you can restore it from the declined list." */
export function declineQuestion(teamName: string): string {
  return `Decline ${teamName}? The captain can ask again, and you can restore it from the declined list.`;
}

/** New requests in the list; 0 before it loads. */
export function askingCount(admin: TeamSignupAdmin | null): number {
  return admin ? admin.requests.filter((r) => r.status === "new").length : 0;
}

/** What the web says after the sign-up page is shared while sign-ups are closed; null when open or not loaded. */
export function afterShareNote(admin: TeamSignupAdmin | null): string | null {
  return admin && !admin.open ? TEAM_SIGNUP_WORDS.sharedWhileClosed : null;
}

export type RequestCard = {
  id: string;
  teamName: string;
  waitlist: boolean;
  roster: { name: string; sl: number }[];
  slTotal: number;
  /** "Captain: X · phone · email" (email left out when none). Director only. */
  contactLine: string;
  /** "Over your SL cap of N" when the team's SL is over the event's cap. */
  overCap: string | null;
  /** False while the event is cancelled: a request can still be declined, never added. */
  canAdd: boolean;
};

export type DeclinedRow = {
  id: string;
  teamName: string;
  /** "Ann (5), Bo (4), Cy (6) · SL 15". */
  rosterLine: string;
  contactLine: string;
  /** False while the event is cancelled. */
  canRestore: boolean;
};

export type TeamSignupsView = {
  open: boolean;
  /** TEAM_SIGNUP_WORDS.open or .closed. */
  toggleLabel: string;
  /** openHelp or closedHelp, then privateNote, joined by a space. */
  help: string;
  cancelledNote: string | null;
  /** "Asking to join (N)". */
  askingHeading: string;
  /** New requests, oldest first (the server's order). */
  asking: RequestCard[];
  /** TEAM_SIGNUP_WORDS.none when nobody is asking. */
  empty: string | null;
  /** "N added to your teams", null with none. */
  addedLine: string | null;
  /** "Declined (N)", null with none. */
  declinedHeading: string | null;
  declined: DeclinedRow[];
};

/** "Captain: X · phone · email", the empties left out. Director only, on this tab only. */
const contactLine = (r: TeamRequest) => [`Captain: ${r.captainName}`, r.phone, r.email].filter(Boolean).join(" · ");

export function teamSignupsView(e: TeamEvent, admin: TeamSignupAdmin): TeamSignupsView {
  const fresh = admin.requests.filter((r) => r.status === "new");
  const added = admin.requests.filter((r) => r.status === "added");
  const declined = admin.requests.filter((r) => r.status === "declined");
  const cancelled = e.cancelled != null;
  return {
    open: admin.open,
    toggleLabel: admin.open ? TEAM_SIGNUP_WORDS.open : TEAM_SIGNUP_WORDS.closed,
    help: `${admin.open ? TEAM_SIGNUP_WORDS.openHelp : TEAM_SIGNUP_WORDS.closedHelp} ${TEAM_SIGNUP_WORDS.privateNote}`,
    cancelledNote: cancelled ? TEAM_SIGNUP_WORDS.cancelled : null,
    askingHeading: `Asking to join (${fresh.length})`,
    asking: fresh.map((r) => {
      const sl = teamSl(r);
      return {
        id: r.id,
        teamName: r.teamName,
        waitlist: r.waitlist,
        roster: r.players.map((p) => ({ name: p.name, sl: p.sl })),
        slTotal: sl,
        contactLine: contactLine(r),
        overCap: sl > e.slCap ? `Over your SL cap of ${e.slCap}` : null,
        canAdd: !cancelled,
      };
    }),
    empty: fresh.length === 0 ? (admin.requests.length > 0 ? TEAM_SIGNUP_WORDS.noneWaiting : TEAM_SIGNUP_WORDS.none) : null,
    addedLine: added.length > 0 ? `${added.length} added to your teams` : null,
    declinedHeading: declined.length > 0 ? `Declined (${declined.length})` : null,
    declined: declined.map((r) => ({
      id: r.id,
      teamName: r.teamName,
      rosterLine: `${r.players.map((p) => `${p.name} (${p.sl})`).join(", ")} · SL ${teamSl(r)}`,
      contactLine: contactLine(r),
      canRestore: !cancelled,
    })),
  };
}

/**
 * The key that reads team requests, or null while the server has never stored the event (rev 0 or
 * missing). The save route makes the key's row with the first save, so a read before it is answered
 * "wrong key", and a wrong key stops the reads for good (UI QA on PR 363, M1).
 */
export function teamSignupsKey(saved: { key: string; rev?: number }): string | null {
  return (saved.rev ?? 0) > 0 ? saved.key : null;
}

/** What the Sign-ups tab says until the event's first save lands, by the save chip's state. */
export function teamSignupsWaitLine(save: SaveState): string {
  switch (save.status) {
    case "saving":
    case "saved":
    case "offline":
      return `${TEAM_SIGNUP_WORDS.saving} ${TEAM_SIGNUP_WORDS.savingHelp}`;
    default:
      // Refused, deleted or a conflict: the save chip says why.
      return TEAM_SIGNUP_WORDS.notSavedHelp;
  }
}

/** DMS1's apply for the open team event. */
export type TeamApply = (fn: (e: TeamEvent) => TeamEvent) => Promise<{ ok: true } | { ok: false; message: string }>;

export type TeamChange =
  | { ok: true }
  | { ok: false; reason: "busy" | "cancelled" | "not-director" | "loading" | "refused" | "no-answer" | "not-added"; message: string };

export type TeamSignupsState = {
  /** Null until the first list (and after the key is refused). */
  admin: TeamSignupAdmin | null;
  problem: string | null;
  notDirector: boolean;
  /** The request whose change is on its way. */
  busy: string | null;
};

export type TeamSignupsController = {
  state(): TeamSignupsState;
  subscribe(listener: (s: TeamSignupsState) => void): () => void;
  refresh(): Promise<"shown" | "skipped" | "offline" | "refused">;
  /** Opens closed sign-ups or closes open ones, then reads the list again. */
  toggle(): Promise<TeamChange>;
  /** Adds the request's team to `e` through `apply` (unless it is already on the list), then marks it added. */
  add(e: TeamEvent, requestId: string, apply: TeamApply): Promise<TeamChange>;
  decline(requestId: string): Promise<TeamChange>;
  restore(e: TeamEvent, requestId: string): Promise<TeamChange>;
  /** Corrects a request's team name, captain's contact and players' names (the Edit form), then reads the list again. */
  edit(requestId: string, team: TeamSignupInput): Promise<TeamChange>;
};

type Refusal = Extract<TeamChange, { ok: false }>;

export function createTeamSignupsController(deps: { id: string; key: string; server: TeamSignupServer }): TeamSignupsController {
  const { id, key, server } = deps;
  let state: TeamSignupsState = { admin: null, problem: null, notDirector: false, busy: null };
  const listeners = new Set<(s: TeamSignupsState) => void>();
  const set = (patch: Partial<TeamSignupsState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  };
  // A read on its way: polls don't stack up on slow wifi.
  let reading = false;

  /** A wrong key: the list (with captains' contacts) is dropped and nothing is asked again. */
  const refuseKey = (message: string): Refusal => {
    set({ admin: null, problem: message, notDirector: true });
    return { ok: false, reason: "not-director", message };
  };

  async function read(): Promise<"shown" | "offline" | "refused"> {
    reading = true;
    try {
      const answer = await server.requests(id, key);
      if (answer.ok) {
        set({ admin: answer.value, problem: null });
        return "shown";
      }
      if (answer.kind === "not-director") {
        refuseKey(answer.message);
        return "refused";
      }
      // Offline or refused for another reason: the last list stays, with the server's words.
      set({ problem: answer.message });
      return "offline";
    } finally {
      reading = false;
    }
  }

  const refresh = async (): Promise<"shown" | "skipped" | "offline" | "refused"> => {
    if (reading || state.notDirector) return "skipped";
    return read();
  };

  /** After a change went through: read the list now, even while a poll is on its way, so the screen shows it. */
  const reread = async () => {
    if (!state.notDirector) await read();
  };

  /** Why no change can be sent now, or null. */
  const gate = (): Refusal | null => {
    if (state.notDirector) return { ok: false, reason: "not-director", message: state.problem ?? "" };
    if (!state.admin) return { ok: false, reason: "loading", message: TEAM_SIGNUP_WORDS.loading };
    if (state.busy) return { ok: false, reason: "busy", message: STILL_SENDING };
    return null;
  };

  const find = (requestId: string): TeamRequest | null => state.admin?.requests.find((r) => r.id === requestId) ?? null;

  /** Runs one change to a request; `busy` is set before the first await, so a second tap is refused. */
  const once = async (requestId: string, change: () => Promise<TeamChange>): Promise<TeamChange> => {
    set({ busy: requestId });
    try {
      return await change();
    } finally {
      set({ busy: null });
    }
  };

  /** A failed call: a wrong key drops the list; otherwise `reason` (no answer reads "no-answer" unless `keep`). */
  const failed = (answer: Extract<TeamCallResult<unknown>, { ok: false }>, message: string, keep?: "not-added"): Refusal => {
    if (answer.kind === "not-director") return refuseKey(answer.message);
    if (keep) return { ok: false, reason: keep, message };
    return { ok: false, reason: answer.kind === "unreachable" ? "no-answer" : "refused", message };
  };

  const mark = async (r: TeamRequest, status: TeamRequestStatus): Promise<TeamChange> => {
    const answer = await server.setStatus(id, key, r.id, status);
    if (!answer.ok) {
      if (status === "added") return failed(answer, `${r.teamName} is on your team list, but the request could not be marked added: ${answer.message}`, "not-added");
      if (status === "new") return failed(answer, `Could not restore ${r.teamName}: ${answer.message}`);
      return failed(answer, answer.message);
    }
    await reread();
    return { ok: true };
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    async toggle() {
      const blocked = gate();
      if (blocked) return blocked;
      const answer = await server.setOpen(id, key, !state.admin!.open);
      if (!answer.ok) return failed(answer, answer.message);
      await reread();
      return { ok: true };
    },
    async add(e, requestId, apply) {
      const blocked = gate();
      if (blocked) return blocked;
      if (e.cancelled != null) return { ok: false, reason: "cancelled", message: CANCELLED };
      const r = find(requestId);
      if (!r) return { ok: false, reason: "refused", message: NO_SUCH_REQUEST };
      return once(r.id, async () => {
        // A team already on the list (added earlier, then the request could not be marked) is only marked, never added twice.
        if (!isOnTeamList(e, r)) {
          const added = await apply((x) => addTeam(x, requestToTeam(r)));
          if (!added.ok) return { ok: false, reason: "refused", message: added.message };
        }
        return mark(r, "added");
      });
    },
    async decline(requestId) {
      const blocked = gate();
      if (blocked) return blocked;
      // Allowed while the event is cancelled (D-T02): a request can be declined, never added.
      const r = find(requestId);
      if (!r) return { ok: false, reason: "refused", message: NO_SUCH_REQUEST };
      return once(r.id, () => mark(r, "declined"));
    },
    async restore(e, requestId) {
      const blocked = gate();
      if (blocked) return blocked;
      if (e.cancelled != null) return { ok: false, reason: "cancelled", message: CANCELLED };
      const r = find(requestId);
      if (!r) return { ok: false, reason: "refused", message: NO_SUCH_REQUEST };
      return once(r.id, () => mark(r, "new"));
    },
    async edit(requestId, team) {
      const blocked = gate();
      if (blocked) return blocked;
      // Allowed while the event is cancelled: a correction is the captain's right while the request is kept.
      const r = find(requestId);
      if (!r) return { ok: false, reason: "refused", message: NO_SUCH_REQUEST };
      return once(r.id, async () => {
        const answer = await server.edit(id, key, r.id, team);
        if (!answer.ok) return failed(answer, answer.message);
        await reread();
        return { ok: true };
      });
    },
  };
}
