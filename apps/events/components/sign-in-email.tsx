"use client";

// The account page's "Sign-in email" card (decision 0042): the address you sign in with, a
// form to change it, and a change waiting for its confirm link with a way to cancel it.
// Supabase Auth sends the link and swaps the address only once it's opened; this card says
// so plainly. EmailCard draws a state and calls back, so tests press its buttons;
// SignInEmail holds the state and runs the shared steps (lib/sign-in-email.ts).

import { useEffect, useRef, useState } from "react";
import type { AccountClient } from "@runout/api/account-client";
import { cancelEmail, loadEmail, NOTHING_CHANGES_YET, sendEmailChange, waitingFor, type EmailSaid, type EmailStep, type EmailView } from "@runout/domain/email-change";
import { browserStorage, webEmailDeps } from "@/lib/sign-in-email";

export type EmailCardProps = {
  /** Null while the first read is under way or failed. */
  view: EmailView | null;
  /** Why the first read failed, or null. */
  failed: string | null;
  said: EmailSaid | null;
  busy: boolean;
  typed: string;
  onType: (value: string) => void;
  onSend: () => void;
  onCancel: () => void;
  onRetry: () => void;
};

export function EmailCard({ view, failed, said, busy, typed, onType, onSend, onCancel, onRetry }: EmailCardProps) {
  const fieldProblem = said && !said.ok && said.field === "email" ? said.message : null;
  const line = said && !(said.field === "email" && !said.ok) ? said : null;
  return (
    <section className="card stack" aria-labelledby="sign-in-email-h">
      <h2 id="sign-in-email-h" className="account-h2">
        Sign-in email
      </h2>
      {failed ? (
        <>
          <p className="field-error" role="alert">
            {failed}
          </p>
          <button className="btn small" type="button" onClick={onRetry}>
            Try again
          </button>
        </>
      ) : !view ? (
        <p className="small muted">Loading</p>
      ) : (
        <>
          <p>
            You sign in with <strong>{view.email}</strong>.
          </p>
          {view.pending ? (
            <div className="stack" style={{ gap: 6 }}>
              <p className="banner" role="status">
                {waitingFor(view.pending.email, view.pending.sentAt)}
              </p>
              <p className="small muted">{NOTHING_CHANGES_YET}</p>
              <button className="btn small" type="button" disabled={busy} onClick={onCancel}>
                Cancel this change
              </button>
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                onSend();
              }}
            >
              <label className="field">
                <span>New email</span>
                <input
                  className="input"
                  type="email"
                  autoComplete="email"
                  value={typed}
                  onChange={(e) => onType(e.target.value)}
                  aria-invalid={fieldProblem !== null}
                />
              </label>
              {fieldProblem ? (
                <p className="field-error" role="alert">
                  {fieldProblem}
                </p>
              ) : null}
              <p className="small muted">We send a confirm link to the new address. Nothing changes until you open it.</p>
              <button className="btn" type="submit" disabled={busy || !typed.trim()}>
                {busy ? "Sending" : "Send confirm link"}
              </button>
            </form>
          )}
        </>
      )}
      {line ? (
        line.ok ? (
          <p className="banner" role="status">
            {line.message}
          </p>
        ) : (
          <p className="field-error" role="alert">
            {line.message}
          </p>
        )
      ) : null}
    </section>
  );
}

export function SignInEmail({ client, userId }: { client: AccountClient; userId: string }) {
  const [view, setView] = useState<EmailView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<EmailSaid | null>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  // One step at a time, even on a quick double press (read only in handlers).
  const running = useRef(false);

  const take = (step: EmailStep, first: boolean) => {
    if (step.ok) {
      setView(step.view);
      setFailed(null);
    } else if (first) setFailed(step.said.message);
    setSaid(step.ok ? step.said : first ? null : step.said);
    return step;
  };

  const run = async (fn: () => Promise<EmailStep>, first = false) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const step = take(await fn(), first);
      if (step.ok && !first) setTyped("");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    const deps = webEmailDeps(client, userId, browserStorage());
    let stopped = false;
    const t = setTimeout(() => {
      void loadEmail(deps).then((step) => {
        if (!stopped) take(step, true);
      });
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
  }, [client, userId]);

  const deps = () => webEmailDeps(client, userId, browserStorage());
  return (
    <EmailCard
      view={view}
      failed={failed}
      said={said}
      busy={busy}
      typed={typed}
      onType={(v) => {
        setTyped(v);
        if (said && !said.ok) setSaid(null);
      }}
      onSend={() => view && void run(() => sendEmailChange(deps(), typed, view.email))}
      onCancel={() => void run(() => cancelEmail(deps()))}
      onRetry={() => void run(() => loadEmail(deps()), true)}
    />
  );
}
