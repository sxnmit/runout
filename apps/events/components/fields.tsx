"use client";

import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { parseWhole, type Typed, type WholeRule } from "@runout/domain/money";

/**
 * A whole-number input that saves when you leave the field or press Enter.
 * What was typed is checked, never cleaned up into another number: "2O" stays
 * on screen with a reason under it and is not saved. Clearing the field puts
 * the saved value back.
 *
 * A button that acts on this value can be tapped before the field is left, so
 * `onDraft` reports what is typed as it changes (null once nothing is waiting
 * to be saved), and anything still waiting is saved if the field goes away.
 * When that button refuses the value, `ref.showProblem()` takes the director
 * back to the field with its reason showing. `check` refuses a new number
 * that reads fine but can't go with the rest, such as a cut above the entry.
 */
export function NumberField({
  label,
  value,
  onCommit,
  onDraft,
  money,
  min,
  max,
  disabled,
  describedBy,
  check,
  ref,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  onDraft?: (typed: Typed | null) => void;
  disabled?: boolean;
  /** The id of a note that explains the field, such as why it is locked. */
  describedBy?: string;
  /** Why a new value (not the saved one) can't be saved, or null when it can. */
  check?: (n: number) => string | null;
  ref?: Ref<FieldHandle>;
} & WholeRule) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);
  const rule = { money, min, max };
  const read = (text: string): Typed => {
    const typed = parseWhole(text, rule);
    const problem = typed.ok && typed.value !== value ? check?.(typed.value) : null;
    return problem ? { ok: false, error: problem } : typed;
  };

  useImperativeHandle(ref, () => ({
    showProblem() {
      input.current?.focus();
      const typed = draft == null || draft.trim() === "" ? null : read(draft);
      if (typed && !typed.ok) setError(typed.error);
    },
  }));

  const change = (text: string) => {
    setDraft(text);
    const typed = text.trim() === "" ? null : read(text);
    // Once a reason is showing, it follows the typing, so it goes as soon as the value is fixed.
    if (error) setError(typed && !typed.ok ? typed.error : null);
    onDraft?.(typed);
  };

  const commit = () => {
    if (draft == null) return;
    if (draft.trim() === "") {
      setDraft(null);
      setError(null);
      onDraft?.(null);
      return;
    }
    const typed = read(draft);
    if (!typed.ok) return setError(typed.error);
    setDraft(null);
    setError(null);
    onDraft?.(null);
    if (typed.value !== value) onCommit(typed.value);
  };

  // A tab switch can take the field away without a blur on some phones.
  const pending = useRef(commit);
  useEffect(() => {
    pending.current = commit;
  });
  useEffect(() => () => pending.current(), []);

  // The reason sits outside the label, so the field's name stays just its label.
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        ref={input}
        className="input"
        inputMode="numeric"
        value={draft ?? String(value)}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={[error && errorId, describedBy].filter(Boolean).join(" ") || undefined}
        onChange={(e) => change(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {error && (
        <span id={errorId} className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export type FieldHandle = {
  /** Moves the focus to the field and shows why what is typed there is refused, if it is. */
  showProblem: () => void;
};

/** A text input that saves when you leave the field. */
export function TextField({
  label,
  value,
  onCommit,
  type = "text",
}: {
  label: string;
  value: string;
  onCommit: (s: string) => void;
  type?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        type={type}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft != null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
      />
    </label>
  );
}
