"use client";

// Practice, "Your data" tab: download a copy of all my practice, or delete all
// of it after a confirm step that lists what goes. The steps live in
// lib/practice-data.ts; this only draws them and wires the browser download.

import { useEffect, useId, useRef, useState } from "react";
import { practiceCall } from "@/lib/practice-api";
import { DELETE_WORD, IDLE, askDelete, canDelete, canKeep, canStart, cancel, createStepper, runDelete, runExport, typed, whatGoes, type DataDeps, type DataState } from "@/lib/practice-data";

/** The browser download: a link to the file, clicked once. */
function download(name: string, text: string) {
  const href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export default function DataTab({ token, onDeleted }: { token: string; onDeleted: () => Promise<void> }) {
  const [state, setState] = useState<DataState>(IDLE);
  const wordId = useId();
  const deps: DataDeps = { call: practiceCall, token, save: download };
  // One step at a time: a second press while a call is out sends nothing.
  const [step] = useState(() => createStepper(setState));
  const word = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const shown = useRef(state.step);
  useEffect(() => {
    // Opening the confirm step removes the button that had focus, so focus moves to the DELETE box;
    // leaving it puts focus back on the button that opened it.
    if (shown.current === state.step) return;
    shown.current = state.step;
    (state.step === "confirm" ? word.current : opener.current)?.focus();
  }, [state.step]);

  return (
    <div className="stack">
      {state.step === "idle" && state.note && (
        <p className={`banner${state.note.tone === "warn" ? " warn" : ""}`} role={state.note.tone === "warn" ? "alert" : "status"}>
          {state.note.text}
        </p>
      )}
      <section className="card stack" aria-labelledby="practice-export-head">
        <h2 className="practice-name" id="practice-export-head">
          Download my practice
        </h2>
        <p className="small muted">A file with every drill you wrote, its share link, and every session and score you logged.</p>
        <div className="btn-row">
          <button type="button" className="btn" disabled={!canStart(state)} onClick={() => void step(state, () => runExport(deps))}>
            Download my practice
          </button>
        </div>
      </section>
      <section className="card stack" aria-labelledby="practice-forget-head">
        <h2 className="practice-name" id="practice-forget-head">
          Delete all my practice
        </h2>
        {state.step !== "confirm" ? (
          <>
            <p className="small muted">Deletes your own drills, their share links, and every session and score. You&apos;ll see what goes before anything is deleted.</p>
            <div className="btn-row">
              <button ref={opener} type="button" className="btn danger" disabled={!canStart(state)} onClick={() => void step(state, () => askDelete(deps))}>
                Delete all my practice…
              </button>
            </div>
          </>
        ) : (
          <form
            className="stack"
            role="group"
            aria-label="Delete all my practice?"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!canDelete(state)) return;
              const next = await step(state, () => runDelete(state, deps));
              if (next?.step === "idle") await onDeleted();
            }}
          >
            <p className="small">This deletes:</p>
            <ul className="practice-goes">
              {whatGoes(state.counts).goes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="small muted">{whatGoes(state.counts).stays}</p>
            <label className="field" htmlFor={wordId}>
              <span>Type {DELETE_WORD} to confirm</span>
              <input
                ref={word}
                id={wordId}
                value={state.typed}
                onChange={(e) => setState(typed(state, e.target.value))}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-invalid={state.problem ? true : undefined}
              />
              {state.problem && (
                <span className="field-error" role="alert">
                  {state.problem}
                </span>
              )}
            </label>
            <div className="btn-row">
              <button type="submit" className="btn danger" disabled={!canDelete(state)}>
                Delete everything
              </button>
              <button type="button" className="btn" disabled={!canKeep(state)} onClick={() => setState(cancel())}>
                Keep my practice
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
