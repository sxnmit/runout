"use client";

import { useId } from "react";
import { Balls } from "@/components/ui";

// The shared pieces every screen is built from. Their styles are in app/globals.css,
// on the tokens from @runout/ui/theme. Use these instead of styling one-off markup, so
// every screen keeps one filled main action, settings as switches and statuses as pills.

/** An on/off setting. A setting is never shown as a filled button (D2). */
export function Switch({
  label,
  checked,
  onChange,
  disabled,
  onText = "On",
  offText = "Off",
  describedBy,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** The word under the label for each state, for example "Players can sign up". */
  onText?: string;
  offText?: string;
  describedBy?: string;
}) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-labelledby={`${id}-label`}
      aria-describedby={[`${id}-state`, describedBy].filter(Boolean).join(" ")}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-text">
        <span className="switch-label" id={`${id}-label`}>
          {label}
        </span>
        <span className="switch-state" id={`${id}-state`}>
          {checked ? onText : offText}
        </span>
      </span>
      <span className="switch-track" aria-hidden="true" />
    </button>
  );
}

export type Tone = "neutral" | "ok" | "attention" | "warn" | "accent";

/** A status word in a tinted pill, like "Paid" or "Waiting". Not a button. */
export function Pill({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`pill${tone === "neutral" ? "" : ` ${tone}`}`}>{children}</span>;
}

function Tick() {
  return (
    <svg className="pill-tick" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Paid or Not paid, as a pill that flips when tapped. It names the current state, as the
 * old button did, and says what a tap does in its title.
 */
export function PaidToggle({ paid, onToggle, name }: { paid: boolean; onToggle: () => void; name: string }) {
  return (
    <button
      type="button"
      className="pill-btn"
      aria-pressed={paid}
      title={paid ? `Tap to mark ${name} as not paid` : `Tap to mark ${name} as paid`}
      onClick={onToggle}
    >
      <Pill tone={paid ? "ok" : "attention"}>
        {paid && <Tick />}
        {paid ? "Paid" : "Not paid"}
      </Pill>
    </button>
  );
}

/** The props a field's control takes, so the label, hint and error are tied to it. */
export type ControlProps = {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

/**
 * One form field: label, an "(optional)" tag where it applies, the control, a hint, and the
 * error right under the control, which turns its edge red and is read with it (D17).
 * The control comes from `children`, which gets the props to spread on it.
 */
export function Field({
  label,
  optional,
  hint,
  hintId,
  error,
  children,
  after,
}: {
  label: string;
  optional?: boolean;
  hint?: React.ReactNode;
  /** A fixed id for the hint, when a test or another element needs to find it. */
  hintId?: string;
  error?: string | null;
  children: (control: ControlProps) => React.ReactNode;
  /** Something under the hint, like a link that changes the field. */
  after?: React.ReactNode;
}) {
  const id = useId();
  const hintDomId = hint ? (hintId ?? `${id}-hint`) : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintDomId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="field-optional"> (optional)</span>}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })}
      {error && (
        <span id={errorId} className="field-error" role="alert">
          {error}
        </span>
      )}
      {hint && (
        <span id={hintDomId} className="field-hint">
          {hint}
        </span>
      )}
      {after}
    </div>
  );
}

/** A section's title as a real heading, with an optional count beside it (D26). */
export function SectionTitle({
  children,
  count,
  level = 2,
  id,
}: {
  children: React.ReactNode;
  count?: number;
  level?: 2 | 3;
  id?: string;
}) {
  const Tag = level === 2 ? "h2" : "h3";
  return (
    <Tag className="section-title" id={id}>
      <span>{children}</span>
      {count != null && (
        <>
          {" "}
          <span className="count">({count})</span>
        </>
      )}
    </Tag>
  );
}

/**
 * The tab's one main action, fixed just above the tabs (D19). Render it as the last
 * thing a tab returns, outside its .stack, so it can sit at the bottom of the page.
 */
export function ActionBar({ children }: { children: React.ReactNode }) {
  return <div className="action-bar">{children}</div>;
}

/** Plain text in the action bar, for when the main action is not possible yet. */
export function ActionNote({ children }: { children: React.ReactNode }) {
  return <p className="action-note">{children}</p>;
}

/** Lives as balls with the number beside them, and small minus and plus buttons (D4, D20). */
export function LivesCounter({
  lives,
  name,
  onMinus,
  onPlus,
}: {
  lives: number;
  name: string;
  onMinus?: () => void;
  onPlus?: () => void;
}) {
  const words = lives === 0 ? "Out" : `${lives} ${lives === 1 ? "life" : "lives"}`;
  return (
    <span className="lives">
      {onMinus && (
        <button type="button" className="lives-btn" onClick={onMinus} aria-label={`Remove a life from ${name}`}>
          −
        </button>
      )}
      {lives > 0 && <Balls lives={lives} />}
      <span className="lives-count" aria-hidden={lives > 0 ? true : undefined}>
        {words}
      </span>
      {onPlus && (
        <button type="button" className="lives-btn" onClick={onPlus} aria-label={`Add a life to ${name}`}>
          +
        </button>
      )}
    </span>
  );
}

/** The page's shape in grey while it loads, with a line saying what is loading (D24). */
export function LoadingShape({ what }: { what: string }) {
  return (
    <div className="stack" aria-busy="true">
      <span className="skeleton line" aria-hidden="true" />
      <span className="skeleton heading" aria-hidden="true" />
      <span className="skeleton box" aria-hidden="true" />
      <p className="small muted" role="status">
        {what}
      </p>
    </div>
  );
}
