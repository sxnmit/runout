"use client";

import { useEffect, useState } from "react";
import { Field } from "@/components/kit";
import "@/app/makeover/fields.css";

// Settings that save when you leave the field. Built on the shared Field (label, hint and
// error tied to the control), with a small "Saved" tick beside the label once the change is
// in (D24), so nobody has to watch the header to know it took.

/** What onCommit returns: true when the change was applied. Anything else shows no tick. */
type Commit = boolean | void | Promise<boolean | void>;

const SAVED_SHOWN_MS = 2500;

/** "Saved" for a moment after `mark(true)`, announced politely to screen readers. */
function useSavedTick() {
  const [shownAt, setShownAt] = useState(0);
  useEffect(() => {
    if (!shownAt) return;
    const timer = setTimeout(() => setShownAt(0), SAVED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shownAt]);
  const mark = (result: Commit) => {
    void Promise.resolve(result).then((ok) => {
      if (ok === true) setShownAt(Date.now());
    });
  };
  // Always in the page (empty when hidden), so screen readers hear "Saved" when it fills.
  const tick = (
    <span className="field-saved" aria-live="polite">
      {shownAt ? (
        <>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Saved
        </>
      ) : null}
    </span>
  );
  return { mark, tick };
}

/** A whole-number input that saves when you leave the field. */
export function NumberField({
  label,
  value,
  onCommit,
  hint,
  short = false,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => Commit;
  hint?: React.ReactNode;
  /** A field for a few digits, sized to fit them instead of the whole row (D28). */
  short?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { mark, tick } = useSavedTick();
  return (
    <Field label={label} hint={hint} after={tick}>
      {(control) => (
        <input
          {...control}
          className={`input${short ? " input-short" : ""}`}
          inputMode="numeric"
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
          onBlur={() => {
            if (draft != null && draft !== "" && Number(draft) !== value) mark(onCommit(Number(draft)));
            setDraft(null);
          }}
        />
      )}
    </Field>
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
  onCommit: (s: string) => Commit;
  type?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { mark, tick } = useSavedTick();
  return (
    <Field label={label} after={tick}>
      {(control) => (
        <input
          {...control}
          className="input"
          type={type}
          value={draft ?? value}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft != null && draft !== value) mark(onCommit(draft));
            setDraft(null);
          }}
        />
      )}
    </Field>
  );
}
