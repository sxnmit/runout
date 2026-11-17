"use client";

import { useState } from "react";

/** A whole-number input that saves when you leave the field. */
export function NumberField({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        inputMode="numeric"
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
        onBlur={() => {
          if (draft != null && draft !== "" && Number(draft) !== value) onCommit(Number(draft));
          setDraft(null);
        }}
      />
    </label>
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
