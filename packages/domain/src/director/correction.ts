// A director's correction of a sign-up's or a team request's details, shared
// by the web's and the phone's Sign-ups tabs: Edit opens a form with what the
// row holds now, Save checks it with the sign-up's own rule, sends it once,
// and closes the form only once the server took it; Cancel closes it and
// sends nothing. The form is held in memory only, like the list it came from
// (players' phones and emails are never stored on the device). Plain .ts with
// no UI import, so Node runs it.

import { changedSignupDetails, checkSignupDetails, detailsOf, SIGNUP_DETAIL_FIELDS, type Registration, type SignupDetailField, type SignupDetails } from "../signup.ts";
import { changedTeamRequest, requestInput, teamSignupProblems, type TeamRequest, type TeamSignupInput } from "../team-signup.ts";

/** The open form: which row, what is typed, what is wrong with it, and whether it is on its way. */
export type Correction<D> = {
  id: string;
  /** What the row held when Edit was tapped: a Save that changes nothing from it sends nothing. */
  start: D;
  draft: D;
  /** The checks' words for what is typed, shown under the form; empty when none. */
  problems: string[];
  /** The server's refusal, or no answer, from the last Save; null otherwise. */
  message: string | null;
  saving: boolean;
};

/** `note`: a plain line the server's answer adds for the director (shown with the saved line). */
export type SendOutcome = { ok: true; note?: string } | { ok: false; message: string };

/**
 * How a Save ended. saved: the server took it and the form closed. unchanged:
 * nothing was different, so nothing was sent and the form closed. invalid:
 * the checks refused it (problems shown), nothing sent. refused: the server
 * said no, or gave no answer (message shown, the form stays open with what
 * was typed). busy: a Save is still on its way. closed: no form is open.
 */
export type SaveOutcome = "saved" | "unchanged" | "invalid" | "refused" | "busy" | "closed";

export type Corrector<D> = {
  state(): Correction<D> | null;
  /** Called on every change. Returns the unsubscribe. */
  subscribe(listener: (state: Correction<D> | null) => void): () => void;
  /** Opens the form for one row, starting from what it holds. Another open form is closed, unsaved. */
  open(id: string, start: D): void;
  /** Changes what is typed. Ignored while a Save is on its way, or with no form open. */
  edit(change: (draft: D) => D): void;
  /** Closes the form and sends nothing. Ignored while a Save is on its way (its answer decides). */
  cancel(): void;
  save(): Promise<SaveOutcome>;
  /** The note the last Save the server took came with (SendOutcome's note); null otherwise. */
  note(): string | null;
};

export function createCorrector<D>(deps: {
  check: (draft: D) => string[];
  /** The fields `draft` changes from `start`; empty: nothing to send. */
  changed: (start: D, draft: D) => string[];
  /** Sends the correction once. Never retried: on no answer it may have gone through. */
  send: (id: string, draft: D) => Promise<SendOutcome>;
}): Corrector<D> {
  let state: Correction<D> | null = null;
  let note: string | null = null;
  const listeners = new Set<(s: Correction<D> | null) => void>();
  const set = (next: Correction<D> | null) => {
    state = next;
    for (const l of [...listeners]) l(state);
  };
  return {
    state: () => state,
    note: () => note,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open(id, start) {
      if (state?.saving) return;
      set({ id, start, draft: start, problems: [], message: null, saving: false });
    },
    edit(change) {
      if (!state || state.saving) return;
      set({ ...state, draft: change(state.draft), message: null });
    },
    cancel() {
      if (state?.saving) return;
      set(null);
    },
    async save() {
      const open = state;
      if (!open) return "closed";
      if (open.saving) return "busy";
      const problems = deps.check(open.draft);
      if (problems.length > 0) {
        set({ ...open, problems, message: null });
        return "invalid";
      }
      if (deps.changed(open.start, open.draft).length === 0) {
        set(null);
        return "unchanged";
      }
      set({ ...open, problems: [], message: null, saving: true });
      note = null;
      const outcome = await deps.send(open.id, open.draft);
      if (outcome.ok) {
        note = outcome.note ?? null;
        set(null);
        return "saved";
      }
      set({ ...open, problems: [], message: outcome.message, saving: false });
      return "refused";
    },
  };
}

// ---------------------------------------------------------------------------
// A player's sign-up
// ---------------------------------------------------------------------------

export const DETAIL_LABEL: Record<SignupDetailField, string> = { name: "Name", phone: "Phone", email: "Email (optional)" };
export { SIGNUP_DETAIL_FIELDS };

/** Words both tabs use. */
export const CORRECTION_WORDS = {
  edit: "Edit",
  save: "Save",
  saving: "Saving",
  cancel: "Cancel",
  signupNote: "Fix what the player typed. Their Fargo rating, skill level and Fargo ID stay as they gave them.",
  inPlayers: "Already in the player list: the list keeps the name it was added with.",
  teamNote: "Fix what the captain typed. Skill levels stay as they gave them.",
  /** Shown on every saved phone change, the same whatever number was typed: the server never says whose a phone is. */
  phoneChanged: "This sign-up stays with this player, even if the number is on another player's record: nothing is moved or merged.",
} as const;

/** The tab's line once a correction is saved: "Saved Ann Lee's details.", then the note if there is one (phoneChanged on a phone change). */
export const savedMessage = (name: string, note: string | null) => (note ? `${savedLine(name)} ${note}` : savedLine(name));

/** "Saved Ann Lee's details." once the server took a correction. */
export const savedLine = (name: string) => `Saved ${name}'s details.`;

/** A corrector for player sign-ups. */
export function signupCorrector(deps: { send: (registrationId: string, details: SignupDetails) => Promise<SendOutcome> }): Corrector<SignupDetails> {
  return createCorrector<SignupDetails>({ check: checkSignupDetails, changed: changedSignupDetails, send: deps.send });
}

/** What the sign-up's edit form starts with. */
export const signupDraft = (r: Registration): SignupDetails => detailsOf(r);

// ---------------------------------------------------------------------------
// A team's request
// ---------------------------------------------------------------------------

/** A corrector for team requests. */
export function teamRequestCorrector(deps: { send: (requestId: string, team: TeamSignupInput) => Promise<SendOutcome> }): Corrector<TeamSignupInput> {
  return createCorrector<TeamSignupInput>({
    // The form's checks; the team size, the SL cap and the other teams are the database's.
    check: (draft) => teamSignupProblems(draft, null).map((p) => p.message),
    changed: (start, draft) =>
      changedTeamRequest({ teamName: start.teamName, captainName: start.captainName, phone: start.captainPhone, email: start.email, players: start.players }, draft),
    send: deps.send,
  });
}

/** What a team request's edit form starts with. */
export const teamDraft = (r: TeamRequest): TeamSignupInput => requestInput(r);

/** A draft with one player's name changed (index from 0). */
export const withPlayerName = (draft: TeamSignupInput, index: number, name: string): TeamSignupInput => ({
  ...draft,
  players: draft.players.map((p, i) => (i === index ? { ...p, name } : p)),
});
