"use client";

import { useParams } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { NumberField } from "@/components/fields";
import { DirectorShell, EventUnavailable } from "@/components/shell";
import { CancelledBanner, EventActions, LeftRunningBanner, type Ask, type EndPreview, type FinishPreview } from "@/components/event-actions";
import { SignupsTab } from "@/components/signups";
import { ResultsPanel } from "@/components/results";
import { DrawHistory, DrawReveal, livesDrawView, type DrawView } from "@/components/draw";
import { Balls, RoundBoard, RoundHead, Sights, StandingsList, WinnerBanner, formatWhen, useNow } from "@/components/ui";
import { directorPot } from "@/lib/pot";
import {
  addPlayer,
  adjustLives,
  alive,
  cancelTournament,
  endEarly,
  finishRefusal,
  finishWith,
  livesForRating,
  payouts,
  removePlayer,
  reportWinner,
  setPaid,
  splitPrize,
  start,
  toPublic,
  updateSettings,
  upgrade,
  type Tournament,
} from "@runout/domain/engine";
import { findSameName, sameNameMessage, tidyName, withNote } from "@runout/domain/names";
import { leftRunning, reopenEvent } from "@runout/domain/lifecycle";
import { MAX_ENTRY } from "@runout/domain/money";
import { cancelledInList, type Registration } from "@runout/domain/signup";
import { cloudEnabled, stillPlayingKey, type Stored } from "@/lib/store";
import { useSavedEvent, type Apply as ApplyOf, type ShareLink } from "@/lib/use-event";
import { useRegistrations } from "@/lib/use-registrations";

type Tab = "round" | "players" | "signups" | "payouts";
type Apply = ApplyOf<Tournament>;

// Before seeds, a lives tournament was published whole. Such a copy can still
// become a director copy. A current public copy cannot: it has no seed.
const fromLegacyPublic = (copy: Stored): Tournament | null => {
  const raw = copy as Tournament;
  return raw.v === 3 ? null : upgrade(raw);
};

export default function Director() {
  const { id } = useParams<{ id: string }>();
  const { saved, status, sync, toast, say, apply, undo, canUndo, share, removeHere, deleteEverywhere } = useSavedEvent<Tournament>(id, {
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

  const [stillPlaying, setStillPlaying, forgetStillPlaying] = useStillPlaying(id);
  // Applies a change. "Still playing" was said about this run of the event, so
  // it is forgotten once a change here finishes the event (a final result, a
  // finish by hand, ending early) or reopens it after a cancel.
  const applyAndForget: Apply = (fn, opts) => {
    let forget = false;
    const ok = apply((before) => {
      const after = fn(before);
      forget = (after.status === "done" && before.status !== "done") || (before.cancelled != null && after.cancelled == null);
      return after;
    }, opts);
    if (ok && forget) forgetStillPlaying();
    return ok;
  };
  // Applies a change and, if it produced a new draw, plays that draw.
  const applyAndShowDraw: Apply = (fn, opts) => {
    let drawn: DrawView | null = null;
    const ok = applyAndForget((before) => {
      const after = fn(before);
      const latest = after.draws.at(-1);
      if (latest && after.draws.length > before.draws.length) drawn = livesDrawView(after, latest);
      return after;
    }, opts);
    if (ok && drawn) setPlaying(drawn);
    return ok;
  };
  const [picked, setPicked] = useState<Tab | null>(null);
  // The question the left-running banner opened in the "This event" section, and a count so a second tap opens it again.
  const [ask, setAsk] = useState<{ which: Ask; n: number } | null>(null);
  const now = useNow();
  const shownTab = picked ?? (saved?.t.status === "setup" ? "players" : "round");
  // The Players tab asks too while anyone in the list came from a sign-up, so a
  // player who cancels after being added is flagged there within one poll.
  const fromSignups = saved?.t.status === "setup" && saved.t.players.some((p) => p.registrationId);
  const signups = useRegistrations(id, saved?.key ?? "", shownTab === "signups" || (shownTab === "players" && Boolean(fromSignups)));

  if (status === "loading") return <main className="app" />;
  if (status !== "ready" || !saved) return <EventUnavailable status={status === "ready" ? "missing" : status} fixHref={`/team/${id}`} />;

  const t = saved.t;
  const tab = shownTab;
  const reopen = () => applyAndForget((x) => reopenEvent(x));
  const askFor = (which: Ask) => {
    setPicked("payouts");
    setAsk((a) => ({ which, n: (a?.n ?? 0) + 1 }));
  };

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
      <RoundHead t={t} pot={directorPot(t)} />
      {t.cancelled && <CancelledBanner cancelled={t.cancelled} onReopen={reopen} />}
      {leftRunning(t, now, stillPlaying) && (
        <LeftRunningBanner onFinish={() => askFor("finish")} onEndEarly={() => askFor("end")} onStillPlaying={() => setStillPlaying(Date.now())} />
      )}
      <Sights />
      {tab === "round" && (
        <RoundTab t={t} apply={applyAndShowDraw} playing={playing} onPlay={setPlaying} onPlayed={stopPlaying} goPlayers={() => setPicked("players")} />
      )}
      {tab === "players" && (
        <PlayersTab
          t={t}
          apply={applyAndShowDraw}
          goRound={() => setPicked("round")}
          cancelled={cancelledInList(t, signups.data?.registrations ?? [])}
        />
      )}
      {tab === "signups" && <SignupsTab t={t} directorKey={saved.key} signups={signups} apply={apply} share={share} say={say} />}
      {tab === "payouts" && (
        <PayoutsTab
          t={t}
          apply={apply}
          share={share}
          actions={
            <EventActions
              key={ask?.n ?? 0}
              start={ask?.which}
              name={t.name}
              cancelled={t.cancelled != null}
              canCancel={t.status !== "done"}
              endPreview={endPreviewOf(t)}
              finishPreview={finishPreviewOf(t)}
              moneyHeld={payouts(t).collected}
              unsent={saved.unsent === true}
              published={(saved.rev ?? 0) > 0}
              share={share}
              onCancel={(reason) => apply((x) => cancelTournament(x, reason))}
              onReopen={reopen}
              onEndEarly={(reason) => applyAndForget((x) => endEarly(x, reason))}
              onFinish={(winner, runnerUp, note) => applyAndForget((x) => finishWith(x, winner, runnerUp, note))}
              removeHere={removeHere}
              deleteEverywhere={deleteEverywhere}
            />
          }
        />
      )}
      {(tab === "payouts" || (tab === "round" && t.status === "done" && !playing)) && <ResultsPanel t={t} directorKey={saved.key} say={say} />}
    </DirectorShell>
  );
}

/** Who can be named the winner and runner-up, and what they're paid, or null when the tournament can't be finished by hand. */
function finishPreviewOf(t: Tournament): FinishPreview | null {
  if (t.status !== "running" || t.cancelled) return null;
  const { first, second } = payouts(t);
  const players = alive(t).sort((a, b) => a.name.localeCompare(b.name));
  const lastOut = t.players.filter((p) => p.lives === 0).sort((a, b) => (b.out ?? 0) - (a.out ?? 0))[0]?.name ?? null;
  return {
    players: players.map((p) => ({ id: p.id, name: p.name })),
    first,
    second,
    lastOut,
    refusal: (winner, runnerUp) => finishRefusal(t, winner, runnerUp),
  };
}

/**
 * When the director last said "Still playing" on this phone, so the
 * left-running banner waits for another 12 quiet hours from then. Kept on the
 * phone only: it is not a change to the event. The third function forgets it.
 */
function useStillPlaying(id: string): [number | null, (at: number) => void, () => void] {
  const [at, setAt] = useState<number | null>(() => {
    try {
      const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(stillPlayingKey(id));
      return raw ? Number(raw) || null : null;
    } catch {
      return null;
    }
  });
  const save = useCallback(
    (when: number) => {
      setAt(when);
      try {
        localStorage.setItem(stillPlayingKey(id), String(when));
      } catch {
        // Storage blocked: the banner stays hidden until the page is opened again.
      }
    },
    [id],
  );
  const forget = useCallback(() => {
    setAt(null);
    try {
      localStorage.removeItem(stillPlayingKey(id));
    } catch {
      // Storage blocked: nothing was kept.
    }
  }, [id]);
  return [at, save, forget];
}

/** What ending now would pay out, or null when the tournament can't be ended early. */
function endPreviewOf(t: Tournament): EndPreview | null {
  if (t.status !== "running" || t.cancelled) return null;
  const { prize } = payouts(t);
  const { players, each, leftover } = splitPrize(prize, alive(t));
  return { names: players.map((p) => p.name), prize, each, leftover };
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
    if (t.cancelled) return <p className="empty">This event is cancelled. Reopen it to carry on.</p>;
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
      <RoundBoard t={t} onReport={t.cancelled ? undefined : (matchId, winnerId) => apply((x) => reportWinner(x, matchId, winnerId))} />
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
  cancelled,
}: {
  t: Tournament;
  apply: Apply;
  goRound: () => void;
  /** Players whose sign-up was cancelled after they were added, by player id. */
  cancelled: Map<string, Registration>;
}) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState("");
  // Unrated players are assessed by the director, who sets their lives directly.
  // The choice sticks between players, since a league night is mostly one or the other.
  const [unrated, setUnrated] = useState(false);
  const [livesText, setLivesText] = useState("3");
  const [problem, setProblem] = useState<string | null>(null);
  const [paidNow, setPaidNow] = useState(true);
  // A note tells two players with the same name apart on the board (#166).
  const [note, setNote] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const ratingNum = rating === "" ? null : Number(rating);
  // Called off: the list is shown as it stands and nothing in play can change.
  const frozen = t.cancelled != null;
  const livesNum = Number(livesText);
  // The name as typed is already on the list: ask for a note. The note field
  // stays while it is needed, and the warning stays until the note makes the
  // name one the board can tell apart.
  const needsNote = tidyName(name) !== "" && findSameName(t.players, name) !== undefined;
  const listedAs = withNote(name, needsNote ? note : "");
  const clash = needsNote ? findSameName(t.players, listedAs) : undefined;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (clash) return noteRef.current?.focus();
    if (!unrated && ratingNum == null) {
      return setProblem("Enter a Fargo rating, or tap “Don't have a Fargo rating?”");
    }
    if (unrated && !(livesNum >= 1)) return setProblem("Lives must be at least 1");
    const ok = apply((x) =>
      addPlayer(x, {
        name,
        note: needsNote ? note : "",
        rating: unrated ? null : ratingNum,
        lives: unrated ? livesNum : livesForRating(ratingNum),
        paid: paidNow,
      }),
    );
    if (!ok) return;
    setName("");
    setNote("");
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
      {t.status === "setup" && !frozen && (
        <button
          className="btn primary"
          disabled={t.players.length < 2}
          onClick={() => {
            if (apply((x) => start(x))) goRound();
          }}
        >
          {t.players.length < 2 ? "Add at least 2 players to start" : `Start with ${t.players.length} players`}
        </button>
      )}

      {t.status !== "done" && !frozen && (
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
              aria-invalid={clash ? true : undefined}
              aria-describedby={needsNote ? "name-same" : undefined}
              required
            />
          </label>
          {/* Always in the page and empty until a name clashes, so a screen reader announces the warning as it appears. Not shown: the line below the field says the same. */}
          <span
            className="name-same-live"
            aria-live="polite"
            aria-atomic="true"
            style={{ position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 }}
          >
            {clash ? sameNameMessage(clash.name, tidyName(note) !== "") : ""}
          </span>
          {needsNote && (
            <>
              <p id="name-same" className="small" style={clash ? { color: "var(--warn)", fontWeight: 600 } : undefined}>
                {clash ? sameNameMessage(clash.name, tidyName(note) !== "") : `Listed as ${listedAs}.`}
              </p>
              <label className="field">
                <span>Note to tell them apart</span>
                <input
                  ref={noteRef}
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Last initial or nickname"
                  maxLength={30}
                  autoComplete="off"
                  aria-describedby="name-same"
                  aria-invalid={clash && tidyName(note) !== "" ? true : undefined}
                />
              </label>
            </>
          )}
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
              {cancelled.has(p.id) && (
                <span className="small tag warn">
                  Cancelled their sign-up · {formatWhen(cancelled.get(p.id)?.cancelledAt ?? 0)}
                </span>
              )}
              <div className="person-actions">
                <button
                  className={`btn small${p.paid ? "" : " danger"}`}
                  onClick={() => apply((x) => setPaid(x, p.id, !p.paid), { undoable: false })}
                  aria-pressed={p.paid}
                >
                  {p.paid ? "Paid" : "Not paid"}
                </button>
                {t.status !== "done" && !frozen && (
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
                {t.status === "setup" && !frozen && (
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
  actions,
}: {
  t: Tournament;
  apply: Apply;
  share: (which: ShareLink) => void;
  actions: React.ReactNode;
}) {
  const p = payouts(t);
  const deposit = t.depositToHold === true;
  const finished = t.status === "done";
  return (
    <div className="stack">
      <WinnerBanner t={t} />
      {p.split ? (
        <div className="card" style={{ gap: 0 }} aria-label="Prize split">
          <div className="money big">
            <span>Each of {p.split.players.length} gets</span>
            <b>${p.split.each}</b>
          </div>
          <p className="small muted">
            {p.split.players.map((x) => x.name).join(", ")} split ${p.prize}.
            {p.split.leftover > 0 ? ` $${p.split.leftover} doesn't split evenly. Settle it yourself.` : ""}
          </p>
        </div>
      ) : (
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
      )}
      <div className="list">
        <div className="money">
          <span>{p.paidOtherFee > 0 ? `Entries (${p.entrants} players)` : `${p.entrants} players × $${t.entryFee}`}</span>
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
      {p.paidOtherFee > 0 && (
        <p className="small muted">
          {p.paidOtherFee} {p.paidOtherFee === 1 ? "player" : "players"} paid before the entry changed to ${t.entryFee}. Collected counts what each
          player paid.
        </p>
      )}
      {p.unpaid.length > 0 && (
        <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
          Still owing: {p.unpaid.map((x) => x.name).join(", ")}
        </p>
      )}

      <span className="label muted">Settings</span>
      <div className="grid-3">
        <NumberField
          label="Entry ($)"
          value={t.entryFee}
          money
          max={MAX_ENTRY}
          disabled={finished}
          describedBy={finished ? "money-locked-note" : undefined}
          onCommit={(n) => apply((x) => updateSettings(x, { entryFee: n }))}
        />
        <NumberField
          label="Your cut each ($)"
          value={t.houseFee}
          money
          max={MAX_ENTRY}
          disabled={finished}
          describedBy={finished ? "money-locked-note" : undefined}
          onCommit={(n) => apply((x) => updateSettings(x, { houseFee: n }))}
        />
        <NumberField
          label="1st gets (%)"
          value={t.firstPct}
          min={50}
          max={100}
          disabled={finished}
          describedBy={finished ? "money-locked-note" : undefined}
          onCommit={(n) => apply((x) => updateSettings(x, { firstPct: n }))}
        />
      </div>
      {finished && (
        <p id="money-locked-note" className="small muted">
          The event is finished, so the entry, your cut and the split are locked. Undo the last result to change them.
        </p>
      )}
      {!finished && p.paidCount > 0 && (
        <p className="small muted">A new entry applies to players who pay from now on. Anyone already paid stays at what they paid.</p>
      )}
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
      <NumberField label="Tables" value={t.tables} min={1} max={100} onCommit={(n) => apply((x) => updateSettings(x, { tables: n }))} />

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
      {actions}
    </div>
  );
}
