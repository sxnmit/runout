"use client";

// A player's rankings page (/rankings/players/:id, and /rankings/me for the
// signed-in player's own): rating, record, form, rating history and every
// rated match. The player themself (signed in) can leave or rejoin public
// leaderboards, appeal a match within 14 days and see each of their appeals as
// open, upheld or rejected with the hall's note. While they're off public
// leaderboards their own page says so first ("Only you can see this page"), so
// it never reads like the page a stranger gets. The sign-in is this browser's
// Supabase session (lib/account-token.ts): the page reads again when someone
// signs in, out or as someone else, not when only the token is refreshed, and
// each button sends the newest token.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { appealOnServer, myAppealsFromServer, profileFromServer, setPublicOnServer, type RankingsResult } from "@runout/api/rankings-client";
import type { MyAppealReply, ProfileHistoryPoint, ProfileReply } from "@runout/api/rankings";
import { signInKey, tokenNow, useSignIn } from "@/lib/account-token";
import { appealOutcome, matchTitle, MY_APPEALS_WORDS, MY_RANKINGS_PATH, myAppealsView, NOT_LISTED, NOTHING_RATED_YET, ONLY_YOU, STATUS_LABEL } from "@/lib/my-rankings";
import { useNow } from "@/components/ui";
import { GAME_LABEL, NOT_FARGO, Page, pct, PROVISIONAL_NOTE, when } from "./common";

/** `own`: opened as My rankings (/rankings/me), so the page is named that. */
export default function Profile({ playerId, own = false }: { playerId: string; own?: boolean }) {
  const signIn = useSignIn();
  const who = signInKey(signIn);
  const signedIn = signIn.kind === "in";
  const now = useNow();
  // Each answer is kept under the person it was read for, so one read late for someone
  // signed in before is never shown to whoever is signed in now.
  const [answers, setAnswers] = useState<Record<string, RankingsResult<ProfileReply>>>({});
  const load = useCallback(
    (signal?: AbortSignal) => {
      // Until the session is read, a hidden player's own page would answer 404: wait for it.
      if (who === "loading") return Promise.resolve();
      return profileFromServer(playerId, { token: tokenNow(), signal }).then((r) => {
        if (!signal?.aborted) setAnswers((a) => ({ ...a, [`${who}|${playerId}`]: r }));
      });
    },
    [playerId, who],
  );
  useEffect(() => {
    const ask = new AbortController();
    load(ask.signal);
    return () => ask.abort();
  }, [load]);

  const r = answers[`${who}|${playerId}`];
  const mine = !!r?.ok && r.data.mine;
  // The player's own appeals are read only once the server says the page is theirs.
  const appeals = useMyAppeals(mine ? who : null);
  const eyebrow = own ? "My rankings" : "Player";
  if (!r) return <Page eyebrow={eyebrow} title="Loading">{null}</Page>;
  if (!r.ok) {
    const here = `/rankings/players/${encodeURIComponent(playerId)}`;
    return (
      <Page eyebrow={eyebrow} title={r.status === 404 ? "No rankings here" : "Couldn't load this player"}>
        <p className="banner" role="status">
          {r.status === 404 ? NOT_LISTED : r.message}
        </p>
        {r.status === 404 && signIn.kind === "signed-out" && (
          <p className="small">
            If this is you, <Link href={`/account/sign-in?next=${encodeURIComponent(here)}`}>sign in</Link> to see your own page.
          </p>
        )}
        {r.status === 404 && signIn.kind === "in" && !own && (
          <p className="small">
            Looking for your own page? <Link href={MY_RANKINGS_PATH}>Open My rankings</Link>.
          </p>
        )}
      </Page>
    );
  }
  const p = r.data;
  const byMatch = appealsByMatch(appeals.kind === "list" ? appeals.appeals : []);
  const hiddenOwn = p.mine && !p.public;
  return (
    <Page eyebrow={eyebrow} title={p.player.name}>
      {hiddenOwn && <Privacy isPublic={p.public} signedIn={signedIn} onChange={() => load()} />}
      <section className="card stack" style={{ padding: 16, gap: 6 }} aria-label="Rating">
        <span className="rk-sub">Runout rating</span>
        <span className="rk-big">{p.rating}</span>
        <span className="rk-sub">
          {p.games} rated {p.games === 1 ? "game" : "games"} {p.provisional && <span className="rk-pill">Provisional</span>}
        </span>
        {p.provisional && <p className="small muted">{PROVISIONAL_NOTE}</p>}
      </section>

      {p.mine && !hiddenOwn && <Privacy isPublic={p.public} signedIn={signedIn} onChange={() => load()} />}

      {p.mine && <MyAppeals view={appeals} />}

      <section className="rk-stats" aria-label="Record">
        <Stat label="Played" value={p.stats.played} />
        <Stat label="Won - lost" value={`${p.stats.won} - ${p.stats.lost}`} />
        <Stat label="Win rate" value={pct(p.stats.winRate)} />
        <Stat label="Best rating" value={p.stats.bestRating} />
        <Stat label="Streak" value={p.stats.streak ? `${p.stats.streak.length} ${p.stats.streak.kind === "W" ? "won" : "lost"}` : "-"} />
      </section>

      {p.stats.recent.length > 0 && (
        <section className="stack" style={{ gap: 6 }}>
          <h2 className="card-head">Last {p.stats.recent.length}, newest first</h2>
          <div className="rk-form" role="list" aria-label="Recent results">
            {p.stats.recent.map((r, i) => (
              <span key={i} role="listitem" className={r === "W" ? "rk-w" : "rk-l"} aria-label={r === "W" ? "Won" : "Lost"}>
                {r}
              </span>
            ))}
          </div>
        </section>
      )}

      {Object.keys(p.stats.byGameType).length > 1 && (
        <section className="card stack" style={{ padding: 12, gap: 4 }}>
          <h2 className="card-head">By game</h2>
          {Object.entries(p.stats.byGameType).map(([g, s]) => (
            <span key={g} className="small">
              <Link href={`/rankings?game=${g}`}>{GAME_LABEL[g as keyof typeof GAME_LABEL] ?? g}</Link>: {s.won} won, {s.lost} lost
            </span>
          ))}
        </section>
      )}

      {p.history.length > 1 && <Chart history={p.history} />}

      <section className="stack" style={{ gap: 6 }}>
        <h2 className="card-head">Rated matches</h2>
        {p.history.length === 0 ? (
          <p className="muted">{p.mine ? NOTHING_RATED_YET : "No rated matches yet."}</p>
        ) : (
          <ol className="card rk-history">
            {p.history.map((h) => (
              <Match key={h.matchId} h={h} mine={p.mine} signedIn={signedIn} now={now} appeal={byMatch.get(h.matchId)} onAppealed={appeals.reload} />
            ))}
          </ol>
        )}
      </section>
      <p className="small muted">{NOT_FARGO}</p>
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card rk-stat">
      <span className="rk-sub">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/** The rating after each match, oldest on the left. */
function Chart({ history }: { history: ProfileHistoryPoint[] }) {
  const points = [...history].reverse();
  const values = [points[0].before, ...points.map((h) => h.after)];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(20, hi - lo);
  const W = 600;
  const H = 140;
  const x = (i: number) => 30 + (i / (values.length - 1)) * (W - 40);
  const y = (v: number) => 10 + (1 - (v - lo) / span) * (H - 30);
  return (
    <figure className="card" style={{ padding: 12, margin: 0 }}>
      <svg className="rk-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Rating from ${values[0]} to ${values[values.length - 1]} over ${points.length} matches`}>
        <line className="rk-axis" x1={30} x2={W - 10} y1={H - 20} y2={H - 20} />
        <text x={0} y={y(hi) + 4}>{hi}</text>
        <text x={0} y={y(lo) + 4}>{lo}</text>
        <polyline className="rk-line" points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
      </svg>
      <figcaption className="small muted">Rating after each rated match</figcaption>
    </figure>
  );
}

function Match({
  h,
  mine,
  signedIn,
  now,
  appeal,
  onAppealed,
}: {
  h: ProfileHistoryPoint;
  mine: boolean;
  signedIn: boolean;
  now: number;
  appeal?: MyAppealReply;
  onAppealed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const moved = h.after - h.before;
  // One appeal a match: the server refuses a second, so the button goes once one is sent.
  const appealable = mine && now <= h.appealUntil && !appeal;
  return (
    <li className="rk-match">
      <div className="rk-match-top">
        <span>
          <strong>{h.won ? "Won" : "Lost"}</strong> against{" "}
          {h.opponent.id ? <Link href={`/rankings/players/${h.opponent.id}`}>{h.opponent.name}</Link> : h.opponent.name}
        </span>
        <span className={moved >= 0 ? "rk-up" : "rk-down"}>
          {moved >= 0 ? "+" : ""}
          {moved}
        </span>
      </div>
      <span className="rk-sub">
        {when(h.at)} · {GAME_LABEL[h.gameType]} · {h.before} to {h.after}
        {h.corrected && (
          <>
            {" "}
            <span className="rk-pill accent">Corrected by the venue</span>
          </>
        )}
        {appeal && (
          <>
            {" "}
            <span className={appeal.status === "open" ? "rk-pill warn" : "rk-pill"}>Appeal {STATUS_LABEL[appeal.status].toLowerCase()}</span>
          </>
        )}
      </span>
      {appealable &&
        (open ? (
          <AppealForm matchId={h.matchId} signedIn={signedIn} onClose={() => setOpen(false)} onSent={onAppealed} />
        ) : (
          <button type="button" className="link-btn small" onClick={() => setOpen(true)} style={{ justifySelf: "start" }}>
            Something wrong with this result?
          </button>
        ))}
    </li>
  );
}

function AppealForm({ matchId, signedIn, onClose, onSent }: { matchId: string; signedIn: boolean; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  if (state.done) return <p className="small" role="status">Appeal sent. The venue&apos;s manager will look at it.</p>;
  if (!signedIn) return <p className="small muted">Sign in to appeal a result.</p>;
  return (
    <form
      className="rk-form-box"
      onSubmit={async (e) => {
        e.preventDefault();
        setState({ busy: true, error: null, done: false });
        const r = await appealOnServer(matchId, reason, { token: tokenNow() });
        setState({ busy: false, error: r.ok ? null : r.message, done: r.ok });
        if (r.ok) onSent();
      }}
    >
      <label className="field">
        <span>What&apos;s wrong with this result?</span>
        <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} required aria-invalid={!!state.error} aria-describedby={state.error ? `appeal-${matchId}` : undefined} />
      </label>
      {state.error && (
        <p className="field-error" id={`appeal-${matchId}`} role="alert">
          {state.error}
        </p>
      )}
      <div className="btn-row">
        <button type="submit" className="btn small" disabled={state.busy}>
          Send appeal
        </button>
        <button type="button" className="btn small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Appeals = ReturnType<typeof myAppealsView> & { reload: () => void };

/**
 * The signed-in player's own appeals (GET /rankings/me/appeals), read with their token
 * only while `who` names them (null: not their page, so nothing is read). Each answer is
 * kept under the person it was read for, as the page's own read is.
 */
function useMyAppeals(who: string | null): Appeals {
  const [answers, setAnswers] = useState<Record<string, RankingsResult<{ appeals: MyAppealReply[] }>>>({});
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (who === null) return;
    const ask = new AbortController();
    myAppealsFromServer({ token: tokenNow(), signal: ask.signal }).then((r) => {
      if (!ask.signal.aborted) setAnswers((a) => ({ ...a, [who]: r }));
    });
    return () => ask.abort();
  }, [who, tries]);
  const reload = useCallback(() => setTries((n) => n + 1), []);
  return { ...(who === null ? { kind: "off" as const } : myAppealsView(answers[who])), reload };
}

/** The newest appeal on each match, so a match row can say it was appealed. */
function appealsByMatch(appeals: MyAppealReply[]): Map<string, MyAppealReply> {
  const out = new Map<string, MyAppealReply>();
  for (const a of appeals) {
    const held = out.get(a.matchId);
    if (!held || a.openedAt > held.openedAt) out.set(a.matchId, a);
  }
  return out;
}

/** "Your appeals": each one open, upheld or rejected, what that did, and the hall's note. */
function MyAppeals({ view }: { view: Appeals }) {
  if (view.kind === "off") return null;
  return (
    <section className="stack" style={{ gap: 6 }} aria-labelledby="my-appeals-h">
      <h2 className="card-head" id="my-appeals-h">
        {MY_APPEALS_WORDS.title}
      </h2>
      {view.kind === "loading" ? (
        <p className="empty">Loading</p>
      ) : view.kind === "error" ? (
        <div className="banner warn stack" role="alert" style={{ gap: 8 }}>
          <span>{view.message}</span>
          <button type="button" className="btn small" onClick={view.reload} style={{ justifySelf: "start" }}>
            Try again
          </button>
        </div>
      ) : view.kind === "empty" ? (
        <p className="small muted">You haven&apos;t appealed a result. If one looks wrong, open it below within 14 days of the match.</p>
      ) : (
        <ul className="card rk-history" aria-label="Your appeals, newest first">
          {view.appeals.map((a) => {
            const o = appealOutcome(a);
            const decided = a.status !== "open" && a.decidedAt !== undefined;
            return (
              <li key={a.id} className="rk-match">
                <div className="rk-match-top">
                  <strong>{matchTitle(a.match)}</strong>
                  <span className={a.status === "open" ? "rk-pill warn" : a.status === "upheld" ? "rk-pill accent" : "rk-pill"}>{o.label}</span>
                </div>
                {a.match && (
                  <span className="rk-sub">
                    {when(a.match.playedAt)} · {GAME_LABEL[a.match.gameType] ?? a.match.gameType}
                  </span>
                )}
                <span className="small">You said: &ldquo;{a.reason}&rdquo;</span>
                <span className={a.status === "open" ? "small muted" : "small"}>{o.body}</span>
                {o.note && (
                  <span className="small rk-note">
                    <span className="rk-sub">Hall&apos;s reason</span> {o.note}
                  </span>
                )}
                <span className="rk-sub">{decided ? `Decided ${when(a.decidedAt!)}` : `Sent ${when(a.openedAt)}`}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Privacy({ isPublic, signedIn, onChange }: { isPublic: boolean; signedIn: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    // Off public leaderboards, the card comes first and stands out: it is the one thing on
    // the page a stranger would never see.
    <section className={isPublic ? "card stack" : "banner stack"} style={{ padding: isPublic ? 12 : 16, gap: 6 }} aria-label="Public rankings">
      {!isPublic && <strong>{ONLY_YOU}</strong>}
      <span className="small">
        {isPublic
          ? "You're on public leaderboards. Anyone can see your name, rating and results."
          : "You're not on public leaderboards. Runout keeps you off them until you turn this on, and opponents see you as Hidden player. Your rating still counts."}
      </span>
      <button
        type="button"
        className={isPublic ? "btn small" : "btn primary"}
        disabled={busy || !signedIn}
        onClick={async () => {
          setBusy(true);
          const r = await setPublicOnServer(!isPublic, { token: tokenNow() });
          setBusy(false);
          setError(r.ok ? null : r.message);
          if (r.ok) onChange();
        }}
      >
        {isPublic ? "Hide me from public rankings" : "Show me on public rankings"}
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
