"use client";

// The director's Edit form for one sign-up or one team request, shown in place of the row's
// buttons on the Sign-ups tab. What Save and Cancel do is @runout/domain/director/correction's
// (one copy for the web and the phone); these only draw the form. The forms hold no state of
// their own, so the tab's corrector is the one place a draft lives, in memory only.

import { useState, useSyncExternalStore } from "react";
import {
  CORRECTION_WORDS,
  DETAIL_LABEL,
  SIGNUP_DETAIL_FIELDS,
  withPlayerName,
  type Correction,
  type Corrector,
} from "@runout/domain/director/correction";
import type { SignupDetails } from "@runout/domain/signup";
import type { TeamSignupInput } from "@runout/domain/team-signup";

/** One corrector for the life of the tab, and its state as it changes. */
export function useCorrector<D>(
  make: () => Corrector<D>,
): [Corrector<D>, Correction<D> | null] {
  const [corrector] = useState(make);
  const state = useSyncExternalStore(
    corrector.subscribe,
    corrector.state,
    corrector.state,
  );
  return [corrector, state];
}

/** The problems from the checks, or the server's refusal, under the fields. */
function Problems({ state }: { state: Correction<unknown> }) {
  const lines = state.message ? [state.message] : state.problems;
  if (lines.length === 0) return null;
  return (
    <div className="field-error" role="alert">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

/** Save (submits the form) and Cancel. Both are off while the Save is on its way. */
function Buttons({
  state,
  onCancel,
}: {
  state: Correction<unknown>;
  onCancel: () => void;
}) {
  return (
    <div className="person-actions">
      <button
        type="submit"
        className="btn small primary"
        disabled={state.saving}
        aria-busy={state.saving || undefined}
      >
        {state.saving ? CORRECTION_WORDS.saving : CORRECTION_WORDS.save}
      </button>
      <button
        type="button"
        className="btn small"
        disabled={state.saving}
        onClick={onCancel}
      >
        {CORRECTION_WORDS.cancel}
      </button>
    </div>
  );
}

const inputType = { name: "text", phone: "tel", email: "email" } as const;

/** The open form for a player's sign-up: name, phone and email. `inPlayers`: the player list keeps its own copy of the name. */
export function SignupEditForm({
  name,
  state,
  corrector,
  inPlayers,
  onSave,
}: {
  /** The name as the list shows it, for the form's label. */
  name: string;
  state: Correction<SignupDetails>;
  corrector: Corrector<SignupDetails>;
  inPlayers: boolean;
  onSave: () => void;
}) {
  return (
    <form
      className="stack correction"
      aria-label={`Edit ${name}`}
      noValidate
      // Save, or Return in a field: the corrector sends once, whichever comes first.
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <p className="small muted">{CORRECTION_WORDS.signupNote}</p>
      {inPlayers && <p className="small muted">{CORRECTION_WORDS.inPlayers}</p>}
      {SIGNUP_DETAIL_FIELDS.map((field) => (
        <label key={field} className="field">
          <span>{DETAIL_LABEL[field]}</span>
          <input
            className="input"
            type={inputType[field]}
            autoComplete="off"
            value={state.draft[field]}
            readOnly={state.saving}
            onChange={(e) => {
              const text = e.target.value;
              corrector.edit((d) => ({ ...d, [field]: text }));
            }}
          />
        </label>
      ))}
      <Problems state={state} />
      <Buttons state={state} onCancel={() => corrector.cancel()} />
    </form>
  );
}

/** The open form for a team's request: team name, captain's name, phone and email, and each player's name. */
export function TeamRequestEditForm({
  teamName,
  state,
  corrector,
  onSave,
}: {
  teamName: string;
  state: Correction<TeamSignupInput>;
  corrector: Corrector<TeamSignupInput>;
  onSave: () => void;
}) {
  const field = (
    label: string,
    value: string,
    type: string,
    change: (text: string) => (d: TeamSignupInput) => TeamSignupInput,
  ) => (
    <label key={label} className="field">
      <span>{label}</span>
      <input
        className="input"
        type={type}
        autoComplete="off"
        value={value}
        readOnly={state.saving}
        onChange={(e) => {
          const text = e.target.value;
          corrector.edit(change(text));
        }}
      />
    </label>
  );
  const d = state.draft;
  return (
    <form
      className="stack correction"
      aria-label={`Edit ${teamName}`}
      noValidate
      // Save, or Return in a field: the corrector sends once, whichever comes first.
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <p className="small muted">{CORRECTION_WORDS.teamNote}</p>
      {field("Team name", d.teamName, "text", (text) => (x) => ({
        ...x,
        teamName: text,
      }))}
      {field("Captain's name", d.captainName, "text", (text) => (x) => ({
        ...x,
        captainName: text,
      }))}
      {field("Captain's phone", d.captainPhone, "tel", (text) => (x) => ({
        ...x,
        captainPhone: text,
      }))}
      {field("Email (optional)", d.email, "email", (text) => (x) => ({
        ...x,
        email: text,
      }))}
      {d.players.map((p, i) =>
        field(
          `Player ${i + 1} (SL ${p.sl})`,
          p.name,
          "text",
          (text) => (x) => withPlayerName(x, i, text),
        ),
      )}
      <Problems state={state} />
      <Buttons state={state} onCancel={() => corrector.cancel()} />
    </form>
  );
}
