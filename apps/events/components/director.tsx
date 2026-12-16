"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/fields";
import { DirectorShell, EventUnavailable } from "@/components/shell";
import { SignupsTab, useSignupList } from "@/components/signups";
import { DrawHistory, DrawReveal, livesDrawView, type DrawView } from "@/components/draw";
import { Balls, RoundBoard, RoundHead, Sights, StandingsList, WinnerBanner } from "@/components/ui";
import {
  addPlayer,
  adjustLives,
  livesForRating,
  payouts,
  removePlayer,
  reportWinner,
  setPaid,
  start,
  toPublic,
  updateSettings,
  upgrade,
  type Tournament,
} from "@runout/domain/engine";
import { registrationsToAdd, startWithoutMessage, type Registration } from "@runout/domain/signup";
import type { SignupAdmin } from "@/lib/signup-api";
import { cloudEnabled, type Stored } from "@/lib/store";
import { useSavedEvent, type Apply as ApplyOf, type ShareLink } from "@/lib/use-event";

type Tab = "round" | "players" | "signups" | "payouts";
/** The longest Start waits for a fresh sign-up list before going by the last one read. */
const START_CHECK_MS = 4000;
type Apply = ApplyOf<Tournament>;

// Before seeds, a lives tournament was published whole. Such a copy can still
// become a director copy. A current public copy cannot: it has no seed.
const fromLegacyPublic = (copy: Stored): Tournament | null => {
  const raw = copy as Tournament;
  return raw.v === 3 ? null : upgrade(raw);
};

export default function Director() {
  const { id } = useParams<{ id: string }>();
  const { saved, status, sync, toast, say, apply, undo, canUndo, share } = useSavedEvent<Tournament>(id, {
    kind: "lives",
    route: "t",
    // The seed stays behind the director key. Everything else is public.
    publish: toPublic,
    upgrade,
    fromLegacyPublic,
  });
  // The draw being played back on this screen, if any.
  const [playing, setPlaying] = useState<DrawView | null>(null);
  const stopPlaying = useCallback(() => setPlaying(null), []);

  // Applies a change and, if it produced a new draw, plays that draw.
  const applyAndShowDraw: Apply = (fn, opts) => {
    let drawn: DrawView | null = null;
    const ok = apply((before) => {
      const after = fn(before);
      const latest = after.draws.at(-1);
      if (latest && after.draws.length > before.draws.length) drawn = livesDrawView(after, latest);
      return after;
    }, opts);
    if (ok && drawn) setPlaying(drawn);
    return ok;
  };
  const [picked, setPicked] = useState<Tab | null>(null);
  // The check-in view is open on the Sign-ups tab. Kept while the director pops over to add a walk-in.
  const [checkingIn, setCheckingIn] = useState(false);
  // Set when the director leaves check-in to add a walk-in: the add form takes the focus.
  const [focusAdd, setFocusAdd] = useState(false);
  // Set when check-in opens (from the Sign-ups tab or the Start confirm): its count takes the focus.
  const [focusCheckIn, setFocusCheckIn] = useState(false);

  const t0 = saved?.t;
  const tab0: Tab = picked ?? (t0?.status === "setup" ? "players" : "round");
  // The event is in the database: before its first save lands, asking for its sign-ups would be
  // refused as a wrong key, and the list would stop asking for the rest of the visit.
  const inDatabase = (saved?.rev ?? 0) > 0;
  // One copy of the sign-up list for the Sign-ups tab, check-in and Start. It is read every few
  // seconds on the Sign-ups tab, as before, and once when the Players tab opens before the start,
  // so Start can say who signed up but isn't checked in.
  const signups = useSignupList(
    id,
    saved?.key ?? null,
    !cloudEnabled || !t0
      ? "off"
      : tab0 === "signups"
        ? "poll"
        : tab0 === "players" && t0.status === "setup" && inDatabase
          ? "once"
          : "off",
  );

  if (status === "loading") return <main className="app" />;
  if (status !== "ready" || !saved) return <EventUnavailable status={status === "wrong-kind" ? "wrong-kind" : "missing"} fixHref={`/team/${id}`} />;

  const t = saved.t;
  const tab = tab0;

  return (
    <DirectorShell
      sync={sync}
      canUndo={canUndo}
      onUndo={() => {
        // A draw that is about to be undone should not keep playing.
        stopPlaying();
        undo();
      }}
      onShare={() => share("public")}
      shareLabel="Share the live view link"
      tabs={[
        { id: "round", label: "Round" },
        { id: "players", label: `Players (${t.players.length})` },
        { id: "signups", label: "Sign-ups" },
        { id: "payouts", label: "Payouts" },
      ]}
      tab={tab}
      onTab={setPicked}
      toast={toast}
    >
      <RoundHead t={t} />
      <Sights />
      {tab === "round" && (
        <RoundTab t={t} apply={applyAndShowDraw} playing={playing} onPlay={setPlaying} onPlayed={stopPlaying} goPlayers={() => setPicked("players")} />
      )}
      {tab === "players" && (
        <PlayersTab
          t={t}
          apply={applyAndShowDraw}
          goRound={() => setPicked("round")}
          registrations={signups.data?.registrations ?? null}
          loadSignups={cloudEnabled && inDatabase && !signups.notDirector ? signups.refresh : null}
          goCheckIn={() => {
            setCheckingIn(true);
            setFocusCheckIn(true);
            setPicked("signups");
          }}
          focusAdd={focusAdd}
          onFocused={() => setFocusAdd(false)}
        />
      )}
      {tab === "signups" && (
        <SignupsTab
          t={t}
          directorKey={saved.key}
          list={signups}
          apply={apply}
          share={share}
          say={say}
          checkingIn={checkingIn}
          onCheckIn={(open) => {
            setCheckingIn(open);
            setFocusCheckIn(open);
          }}
          focusCheckIn={focusCheckIn}
          onCheckInFocused={() => setFocusCheckIn(false)}
          goPlayers={() => {
            setFocusAdd(true);
            setPicked("players");
          }}
        />
      )}
      {tab === "payouts" && <PayoutsTab t={t} apply={apply} share={share} />}
    </DirectorShell>
  );
}

function RoundTab({
  t,
  apply,
  playing,
  onPlay,
  onPlayed,
  goPlayers,
}: {
  t: Tournament;
  apply: Apply;
  playing: DrawView | null;
  onPlay: (view: DrawView) => void;
  onPlayed: () => void;
  goPlayers: () => void;
}) {
  if (t.status === "setup") {
    return (
      <div className="stack">
        <p className="empty">Add your players, then start. Anyone who arrives late can still be added, and joins from the next round.</p>
        <button className="btn" onClick={goPlayers}>
          Go to players
        </button>
      </div>
    );
  }
  if (playing) return <DrawReveal key={playing.key} view={playing} onDone={onPlayed} />;
  return (
    <div className="stack">
      <WinnerBanner t={t} />
      <RoundBoard t={t} onReport={(matchId, winnerId) => apply((x) => reportWinner(x, matchId, winnerId))} />
      <span className="label muted">Standings</span>
      <StandingsList t={t} />
      <DrawHistory views={t.draws.map((d) => livesDrawView(t, d))} onReplay={onPlay} />
    </div>
  );
}

function PlayersTab({
  t,
  apply,
  goRound,
  registrations,
  loadSignups,
  goCheckIn,
  focusAdd,
  onFocused,
}: {
  t: Tournament;
  apply: Apply;
  goRound: () => void;
  /** The last sign-up list read on this device, or null when none has been read. */
  registrations: Registration[] | null;
  /** Reads the sign-up list now, or null when this device can't (no database, or not the director's key). */
  loadSignups: (() => Promise<SignupAdmin | null>) | null;
  goCheckIn: () => void;
  /** The director came here from check-in to add a walk-in: the name field takes the focus once. */
  focusAdd: boolean;
  onFocused: () => void;
}) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState("");
  // Unrated players are assessed by the director, who sets their lives directly.
  // The choice sticks between players, since a league night is mostly one or the other.
  const [unrated, setUnrated] = useState(false);
  const [livesText, setLivesText] = useState("3");
  const [problem, setProblem] = useState<string | null>(null);
  const [paidNow, setPaidNow] = useState(true);
  const nameRef = useRef<HTMLInputElement>(null);
  // Start was tapped with confirmed sign-ups not checked in: the confirm shows until Start or Back.
  const [confirmStart, setConfirmStart] = useState(false);
  // Start is reading the sign-up list again before it decides whether to ask.
  const [checking, setChecking] = useState(false);
  // Opening and closing the confirm swaps it for the Start button, so the button that was pressed
  // is gone. This says where focus goes after the next render, so nobody is left on the page body.
  const focusNext = useRef<"confirm" | "start" | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const target = focusNext.current === "confirm" ? backRef.current : focusNext.current === "start" ? startRef.current : null;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  useEffect(() => {
    if (!focusAdd) return;
    nameRef.current?.focus();
    onFocused();
  }, [focusAdd, onFocused]);

  const notHere = registrations ? registrationsToAdd(t, registrations).length : 0;

  const begin = () => {
    setConfirmStart(false);
    if (apply((x) => start(x))) goRound();
  };

  // Start asks first when confirmed sign-ups aren't checked in. It reads the list again, since
  // someone may have signed up since the last read; offline it goes by the last list read, and
  // with none read at all it starts as it always has.
  const tryStart = async () => {
    let list = registrations;
    if (loadSignups) {
      setChecking(true);
      try {
        // A stalled connection at the bar must not hold up the start: after a few seconds it
        // goes by the last list read.
        const fresh = await Promise.race([loadSignups(), new Promise<null>((done) => setTimeout(() => done(null), START_CHECK_MS))]);
        list = fresh?.registrations ?? list;
      } finally {
        setChecking(false);
      }
    }
    if (list && registrationsToAdd(t, list).length > 0) {
      // The safe choice takes the focus, so a second Enter can't start without them.
      focusNext.current = "confirm";
      return setConfirmStart(true);
    }
    begin();
  };

  const ratingNum = rating === "" ? null : Number(rating);
  const livesNum = Number(livesText);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unrated && ratingNum == null) {
      return setProblem("Enter a Fargo rating, or tap “Don't have a Fargo rating?”");
    }
    if (unrated && !(livesNum >= 1)) return setProblem("Lives must be at least 1");
    const ok = apply((x) =>
      addPlayer(x, {
        name,
        rating: unrated ? null : ratingNum,
        lives: unrated ? livesNum : livesForRating(ratingNum),
        paid: paidNow,
      }),
    );
    if (!ok) return;
    setName("");
    setRating("");
    setLivesText("3");
    setProblem(null);
    nameRef.current?.focus();
  };

  const switchMode = (toUnrated: boolean) => {
    setUnrated(toUnrated);
    setProblem(null);
  };

  return (
    <div className="stack">
      {t.status === "setup" && confirmStart && notHere > 0 ? (
        <section
          className="card"
          role="alertdialog"
          aria-labelledby="start-without"
          aria-modal="false"
          onKeyDown={(e) => {
            // Escape closes the confirm and stays here, back on the Start button.
            if (e.key !== "Escape") return;
            e.stopPropagation();
            focusNext.current = "start";
            setConfirmStart(false);
          }}
        >
          <p id="start-without" style={{ margin: 0, fontWeight: 600 }}>
            {startWithoutMessage(notHere)}
          </p>
          <div className="grid-2">
            <button className="btn primary" disabled={t.players.length < 2} onClick={begin}>
              Start
            </button>
            <button
              ref={backRef}
              className="btn"
              onClick={() => {
                setConfirmStart(false);
                goCheckIn();
              }}
            >
              Back to check-in
            </button>
          </div>
        </section>
      ) : (
        t.status === "setup" && (
          <button ref={startRef} className="btn primary" disabled={t.players.length < 2 || checking} onClick={() => void tryStart()}>
            {t.players.length < 2 ? "Add at least 2 players to start" : checking ? "Checking sign-ups" : `Start with ${t.players.length} players`}
          </button>
        )
      )}

      {t.status !== "done" && (
        <form className="card" onSubmit={add}>
          <span className="label">{t.status === "setup" ? "Add a player" : "Add a late player"}</span>
          {t.status === "running" && <p className="small muted">They sit out round {t.round} and are in the next draw.</p>}
          <label className="field">
            <span>Name</span>
            <input
              ref={nameRef}
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              autoCapitalize="words"
              required
            />
          </label>
          {unrated ? (
            <div className="field">
              <label htmlFor="lives">Lives</label>
              <div className="stepper">
                <button type="button" onClick={() => setLivesText(String(Math.max(1, (livesNum || 1) - 1)))} aria-label="One less life">
                  −
                </button>
                <input
                  id="lives"
                  inputMode="numeric"
                  value={livesText}
                  onChange={(e) => setLivesText(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                  onFocus={(e) => e.target.select()}
                />
                <button type="button" onClick={() => setLivesText(String((livesNum || 0) + 1))} aria-label="One more life">
                  +
                </button>
              </div>
              <button type="button" className="link-btn" onClick={() => switchMode(false)}>
                Have a Fargo rating?
              </button>
            </div>
          ) : (
            <div className="field">
              <label htmlFor="rating">Fargo rating</label>
              <input
                id="rating"
                className="input"
                inputMode="numeric"
                value={rating}
                onChange={(e) => setRating(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                aria-describedby="rating-lives"
              />
              <span id="rating-lives" className="small muted">
                {ratingNum == null
                  ? "Lives are set from the rating chart."
                  : `Gives you ${livesForRating(ratingNum)} ${livesForRating(ratingNum) === 1 ? "life" : "lives"} based on the rating chart.`}
              </span>
              <button type="button" className="link-btn" onClick={() => switchMode(true)}>
                Don&apos;t have a Fargo rating?
              </button>
            </div>
          )}
          {problem && (
            <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
              {problem}
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={paidNow} onChange={(e) => setPaidNow(e.target.checked)} />
            Paid ${t.entryFee}
          </label>
          <button className="btn primary" type="submit">
            Add player
          </button>
        </form>
      )}

      {t.players.length > 0 && (
        <div className="list">
          {t.players.map((p) => (
            <div key={p.id} className={`person${p.lives === 0 ? " out" : ""}`}>
              <div className="person-top">
                <span>
                  <strong>{p.name}</strong>
                  {p.rating != null && <span className="small muted"> · {p.rating}</span>}
                </span>
                {p.lives > 0 ? <Balls lives={p.lives} /> : <span className="small">Out</span>}
              </div>
              <div className="person-actions">
                <button
                  className={`btn small${p.paid ? "" : " danger"}`}
                  onClick={() => apply((x) => setPaid(x, p.id, !p.paid), { undoable: false })}
                  aria-pressed={p.paid}
                >
                  {p.paid ? "Paid" : "Not paid"}
                </button>
                {t.status !== "done" && (
                  <>
                    <button
                      className="btn small"
                      onClick={() => apply((x) => adjustLives(x, p.id, -1))}
                      aria-label={`Remove a life from ${p.name}`}
                    >
                      − life
                    </button>
                    <button
                      className="btn small"
                      onClick={() => apply((x) => adjustLives(x, p.id, 1))}
                      aria-label={`Add a life to ${p.name}`}
                    >
                      + life
                    </button>
                  </>
                )}
                {t.status === "setup" && (
                  <button className="btn small danger" onClick={() => apply((x) => removePlayer(x, p.id))}>
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PayoutsTab({
  t,
  apply,
  share,
}: {
  t: Tournament;
  apply: Apply;
  share: (which: ShareLink) => void;
}) {
  const p = payouts(t);
  const deposit = t.depositToHold === true;
  return (
    <div className="stack">
      <WinnerBanner t={t} />
      <div className="card" style={{ gap: 0 }}>
        <div className="money big">
          <span>1st place</span>
          <b>${p.first}</b>
        </div>
        <div className="money big">
          <span>2nd place</span>
          <b>${p.second}</b>
        </div>
      </div>
      <div className="list">
        <div className="money">
          <span>
            {p.entrants} players × ${t.entryFee}
          </span>
          <b>${p.expected}</b>
        </div>
        <div className="money">
          <span>Your cut</span>
          <b>${p.house}</b>
        </div>
        <div className="money">
          <span>
            Collected so far ({p.paidCount} of {p.entrants})
          </span>
          <b>${p.collected}</b>
        </div>
      </div>
      {p.unpaid.length > 0 && (
        <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
          Still owing: {p.unpaid.map((x) => x.name).join(", ")}
        </p>
      )}

      <span className="label muted">Settings</span>
      <div className="grid-3">
        <NumberField label="Entry ($)" value={t.entryFee} onCommit={(n) => apply((x) => updateSettings(x, { entryFee: n }))} />
        <NumberField
          label="Your cut each ($)"
          value={t.houseFee}
          onCommit={(n) => apply((x) => updateSettings(x, { houseFee: n }))}
        />
        <NumberField label="1st gets (%)" value={t.firstPct} onCommit={(n) => apply((x) => updateSettings(x, { firstPct: n }))} />
      </div>
      <button
        className={`btn${deposit ? " primary" : ""}`}
        style={{ justifyContent: "space-between" }}
        aria-pressed={deposit}
        aria-describedby="deposit-note"
        disabled={t.status !== "setup"}
        onClick={() => apply((x) => updateSettings(x, { depositToHold: x.depositToHold !== true }))}
      >
        Deposit needed to hold a spot
        <span aria-hidden="true">{deposit ? "On" : "Off"}</span>
      </button>
      <p id="deposit-note" className="small muted">
        Just a note for you. Runout won&apos;t ask players for a deposit or track who paid, and players don&apos;t see this.
      </p>
      <NumberField label="Tables" value={t.tables} onCommit={(n) => apply((x) => updateSettings(x, { tables: n }))} />

      <span className="label muted">Links</span>
      <div className="grid-2">
        <button className="btn" onClick={() => share("public")}>
          Share live view
        </button>
        <button className="btn" onClick={() => share("director")}>
          Copy director link
        </button>
      </div>
      <button className="btn" onClick={() => share("board")}>
        Share big-screen board
      </button>
      {!cloudEnabled && (
        <p className="small muted">
          The live view only works on this device until the database is connected. See the README.
        </p>
      )}
    </div>
  );
}
