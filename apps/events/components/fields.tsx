"use client";

import { useEffect, useId, useRef, useState } from "react";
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
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  onDraft?: (typed: Typed | null) => void;
  disabled?: boolean;
} & WholeRule) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();
  const rule = { money, min, max };

  const change = (text: string) => {
    setDraft(text);
    const typed = text.trim() === "" ? null : parseWhole(text, rule);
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
    const typed = parseWhole(draft, rule);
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
        className="input"
        inputMode="numeric"
        value={draft ?? String(value)}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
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
