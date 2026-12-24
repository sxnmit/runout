"use client";

// Follow one player on the live view: a card at the top that says where they
// are right now, and a tab title that changes when they are called to a table,
// so a phone left on the bar still says "you're up". Everything comes from the
// public copy the page already has; the choice stays on this device.

import { useEffect, useRef, useState } from "react";
import { calledTitle, calledTo, followCard, followChoices, followState, type FollowState } from "@runout/domain/follow";
import type { PublicTournament } from "@runout/domain/engine";
import { Balls } from "@/components/ui";
import { loadFollowed, saveFollowed } from "@/lib/follow-store";
import { useHydrated } from "@/lib/hydrated";
import "./follow.css";

type Seen = { key: string; followed: string | null; state: FollowState | null };
type Call = { matchId: string; table: number };

/** One short buzz. Browsers without vibration (most desktops, iPhone Safari) skip it. */
const VIBRATE_MS = 300;

export function FollowPlayer({ t, hidden = false }: { t: PublicTournament; hidden?: boolean }) {
  const hydrated = useHydrated();
  // undefined until someone picks here: then the device's saved choice applies.
  const [choice, setChoice] = useState<{ id: string | null } | undefined>(undefined);
  const followed = choice !== undefined ? choice.id : hydrated ? loadFollowed(t.id) : null;
  const [picking, setPicking] = useState(false);

  const state = followed ? followState(t, followed) : null;
  const stateKey = followed && state ? `${followed}|${JSON.stringify(state)}` : "";

  // Compare with the state this page saw last time. Picking a player, or the
  // first copy after opening the page, is never a call.
  const [seen, setSeen] = useState<Seen>({ key: "", followed: null, state: null });
  const [call, setCall] = useState<Call | null>(null);
  if (seen.key !== stateKey) {
    const table = state ? calledTo(seen.followed === followed ? seen.state : null, state) : null;
    setSeen({ key: stateKey, followed, state });
    if (table != null && state?.kind === "playing") setCall({ matchId: state.matchId, table });
    else if (call && !(state?.kind === "playing" && state.matchId === call.matchId)) setCall(null);
  }
  const called = call && state?.kind === "playing" && state.matchId === call.matchId ? call : null;

  const calledTable = called?.table ?? null;
  const calledMatch = called?.matchId ?? null;
  useEffect(() => {
    if (calledTable == null) return;
    const before = document.title;
    document.title = calledTitle(calledTable);
    if (typeof navigator.vibrate === "function") navigator.vibrate(VIBRATE_MS);
    return () => {
      document.title = before;
    };
  }, [calledTable, calledMatch]);

  // Where keyboard focus goes after the next render. Picking, Cancel and Stop
  // following each remove the button that was pressed, so without this focus
  // drops to the page body and a keyboard or screen reader user loses their place.
  const focusNext = useRef<"card" | "open" | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const target = focusNext.current === "card" ? cardRef.current : focusNext.current === "open" ? openRef.current : null;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  const pick = (id: string | null) => {
    saveFollowed(t.id, id);
    setChoice({ id });
    setPicking(false);
    focusNext.current = id ? "card" : "open";
  };
  const cancel = () => {
    setPicking(false);
    focusNext.current = followed ? "card" : "open";
  };

  if (hidden || t.players.length === 0) return null;

  if (picking) return <Picker t={t} onPick={pick} onCancel={cancel} />;

  if (!followed) {
    return (
      <button ref={openRef} className="btn follow-open" onClick={() => setPicking(true)}>
        Follow a player
      </button>
    );
  }

  const card = followCard(t, followed);
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`card follow-card${called ? " called" : ""}`}
      aria-label={`Following ${card.name || "a player"}`}
    >
      <div className="follow-head">
        <span className="label">{called ? "You're up" : "Following"}</span>
        <span className="follow-actions">
          <button className="btn small" onClick={() => setPicking(true)}>
            Change
          </button>
          <button className="btn small" onClick={() => pick(null)}>
            Stop following
          </button>
        </span>
      </div>
      {card.name && <span className="follow-name">{card.name}</span>}
      <p className="follow-text" aria-live="polite">
        {card.text}
      </p>
      {card.lives && <span className="small muted">{card.lives}</span>}
    </section>
  );
}

function Picker({ t, onPick, onCancel }: { t: PublicTournament; onPick: (id: string) => void; onCancel: () => void }) {
  const [query, setQuery] = useState("");
  const choices = followChoices(t, query);
  return (
    <section className="card follow-picker" aria-label="Follow a player">
      <div className="follow-head">
        <span className="label">Follow a player</span>
        <button className="btn small" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <label className="field">
        <span>Find a player</span>
        <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" autoFocus />
      </label>
      <ul className="follow-list">
        {choices.map((c) => (
          <li key={c.id}>
            <button className="follow-choice" onClick={() => onPick(c.id)}>
              <span className="follow-choice-name">{c.name}</span>
              {c.lives > 0 && <Balls lives={c.lives} />}
              <span className="small muted follow-choice-state">{c.text}</span>
            </button>
          </li>
        ))}
        {choices.length === 0 && <li className="small muted follow-none">No player matches &ldquo;{query.trim()}&rdquo;</li>}
      </ul>
    </section>
  );
}
