"use client";

// A venue's rankings desk (/rankings/manage/:venueId), for its owner or a
// manager, signed in: open appeals to uphold or reject, correcting or voiding
// any match played at the venue (found through a player's matches), and
// sending a finished event's results to the venue's rankings (any staff
// member with the event's director key). The sign-in is this browser's
// Supabase session (lib/account-token.ts); the appeals are read again when
// someone signs in, out or as someone else, and each button sends the newest
// token, so an hour-old page still works after Supabase refreshes it.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  appealsFromServer,
  correctOnServer,
  decideOnServer,
  profileFromServer,
  sendResultsOnServer,
  type RankingsResult,
} from "@runout/api/rankings-client";
import type { AppealReply, ProfileHistoryPoint } from "@runout/api/rankings";
import type { GameType } from "@runout/domain/rating";
import { signInKey, signInNow, tokenNow, useSignIn } from "@/lib/account-token";
import { GAME_LABEL, GAME_OPTIONS, Page, when } from "./common";

export default function Manage({ venueId }: { venueId: string }) {
  const signIn = useSignIn();
  const board = `/rankings?venue=${encodeURIComponent(venueId)}`;
  if (signIn.kind === "loading") {
    return (
      <Page eyebrow="Venue rankings" title="Rankings desk">
        <p className="empty">Loading</p>
      </Page>
    );
  }
  if (signIn.kind !== "in") {
    const next = `/rankings/manage/${encodeURIComponent(venueId)}`;
    return (
      <Page eyebrow="Venue rankings" title="Sign in to manage rankings">
        <p className="banner" role="status">
          {signIn.kind === "off"
            ? "Accounts aren't switched on here yet, so the rankings desk can't open."
            : "This page is for the venue's owner and managers. Sign in with your venue account to answer appeals and correct results."}
        </p>
        {signIn.kind === "signed-out" && (
          <Link className="btn primary" href={`/account/sign-in?next=${encodeURIComponent(next)}`}>
            Sign in
          </Link>
        )}
        <Link href={board}>See this venue&apos;s leaderboard</Link>
      </Page>
    );
  }
  return (
    <Page eyebrow="Venue rankings" title="Rankings desk">
      <Link className="small" href={board}>
        This venue&apos;s leaderboard
      </Link>
      {/* Keyed on who is signed in: when someone else signs in (another tab), the whole desk
          starts again, so Correct never shows the last person's looked-up matches and Send
          results never keeps the director key they typed. A refreshed token keeps the key. */}
      <Desk key={signInKey(signIn)} venueId={venueId} who={signInKey(signIn)} />
    </Page>
  );
}

function Desk({ venueId, who }: { venueId: string; who: string }) {
  return (
    <>
      <Appeals venueId={venueId} who={who} />
      <SendResults venueId={venueId} />
      <Correct />
    </>
  );
}

function Appeals({ venueId, who }: { venueId: string; who: string }) {
  // Each answer is kept under the person it was read for, so one read late for someone
  // signed in before is never shown to whoever is signed in now.
  const [answers, setAnswers] = useState<Record<string, RankingsResult<{ appeals: AppealReply[] }>>>({});
  const load = useCallback(() => {
    // The key and the token come from one read, so an answer is never filed under someone
    // other than the person whose token asked for it.
    const now = signInNow();
    const asked = `${signInKey(now)}|${venueId}`;
    return appealsFromServer(venueId, { token: now.kind === "in" ? now.token : null }).then((r) => setAnswers((a) => ({ ...a, [asked]: r })));
  }, [venueId]);
  // Read again for each person (who), even without the desk's key above.
  useEffect(() => {
    load();
  }, [load, who]);
  const shown = answers[`${who}|${venueId}`] ?? null;
  return (
    <section className="stack" style={{ gap: 8 }}>
      <h2 className="card-head">Open appeals</h2>
      {shown === null ? (
        <p className="empty">Loading</p>
      ) : !shown.ok ? (
        <p className="banner" role="status">
          {shown.status === 403 ? "Only this venue's owner or a manager can see its appeals." : shown.message}
        </p>
      ) : shown.data.appeals.length === 0 ? (
        <p className="muted">No open appeals.</p>
      ) : (
        <ul className="card rk-history">
          {shown.data.appeals.map((a) => (
            <AppealRow key={a.id} a={a} onDone={load} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AppealRow({ a, onDone }: { a: AppealReply; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [choice, setChoice] = useState<"keep" | "a" | "b" | "void">("keep");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const m = a.match;
  const decide = async (decision: "upheld" | "rejected") => {
    setBusy(true);
    const winner = decision === "upheld" && m && (choice === "a" || choice === "b") ? m[choice].id : undefined;
    const r = await decideOnServer(a.id, { decision, note, ...(winner ? { winner } : {}) }, { token: tokenNow() });
    setBusy(false);
    setError(r.ok ? null : r.message);
    if (r.ok) onDone();
  };
  return (
    <li className="rk-match">
      <strong>
        {a.player.name} appealed {m ? `${m.a.name} vs ${m.b.name}` : "a match"}
      </strong>
      {m && (
        <span className="rk-sub">
          {when(m.playedAt)} · {GAME_LABEL[m.gameType]} · recorded winner {m.winner === m.a.id ? m.a.name : m.b.name}
        </span>
      )}
      <p className="small">&ldquo;{a.reason}&rdquo;</p>
      {m && (
        <label className="field">
          <span>If you uphold it</span>
          <select className="input" value={choice} onChange={(e) => setChoice(e.target.value as typeof choice)}>
            <option value="keep">Keep the recorded winner</option>
            <option value="a">{m.a.name} won</option>
            <option value="b">{m.b.name} won</option>
            <option value="void">It shouldn&apos;t count</option>
          </select>
        </label>
      )}
      <label className="field">
        <span>Note for the record</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="btn-row">
        <button type="button" className="btn small" disabled={busy || choice === "keep"} onClick={() => decide("upheld")}>
          Uphold
        </button>
        <button type="button" className="btn small" disabled={busy} onClick={() => decide("rejected")}>
          Reject
        </button>
      </div>
    </li>
  );
}

function SendResults({ venueId }: { venueId: string }) {
  const [eventId, setEventId] = useState("");
  const [key, setKey] = useState("");
  const [gameType, setGameType] = useState<GameType>("9-ball");
  const [state, setState] = useState<{ busy: boolean; message: string | null; ok: boolean }>({ busy: false, message: null, ok: false });
  return (
    <section className="card stack" style={{ padding: 12, gap: 8 }}>
      <h2 className="card-head">Send a finished event to the rankings</h2>
      <p className="small muted">Use the event&apos;s code and its director key. Sending it again only updates it.</p>
      <form
        className="rk-form-box"
        onSubmit={async (e) => {
          e.preventDefault();
          setState({ busy: true, message: null, ok: false });
          const r = await sendResultsOnServer(eventId.trim().toLowerCase(), { directorKey: key.trim(), venueId, gameType }, { token: tokenNow() });
          setState({
            busy: false,
            ok: r.ok,
            message: r.ok ? `${r.data.recorded} matches recorded${r.data.skipped ? `, ${r.data.skipped} skipped (players without a sign-up record)` : ""}.` : r.message,
          });
        }}
      >
        <label className="field">
          <span>Event code</span>
          <input className="input" value={eventId} onChange={(e) => setEventId(e.target.value)} required autoCapitalize="none" />
        </label>
        <label className="field">
          <span>Director key</span>
          <input className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} required autoComplete="off" />
        </label>
        <label className="field">
          <span>Game</span>
          <select className="input" value={gameType} onChange={(e) => setGameType(e.target.value as GameType)}>
            {GAME_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {state.message && (
          <p className={state.ok ? "small" : "field-error"} role={state.ok ? "status" : "alert"}>
            {state.message}
          </p>
        )}
        <button type="submit" className="btn small" disabled={state.busy}>
          Send results
        </button>
      </form>
    </section>
  );
}

function Correct() {
  const [player, setPlayer] = useState("");
  const [history, setHistory] = useState<{ name: string; id: string; rows: ProfileHistoryPoint[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const find = async () => {
    const id = player.trim().split("/").pop() ?? "";
    const r = await profileFromServer(id, { token: tokenNow() });
    setError(r.ok ? null : r.status === 404 ? "No rated matches for that player." : r.message);
    setHistory(r.ok ? { name: r.data.player.name, id: r.data.player.id, rows: r.data.history } : null);
  };
  return (
    <section className="card stack" style={{ padding: 12, gap: 8 }}>
      <h2 className="card-head">Correct a result</h2>
      <p className="small muted">Paste a player&apos;s rankings link, then pick the match. Only matches played at your venue can be changed here.</p>
      <div className="btn-row">
        <input className="input" aria-label="Player's rankings link" value={player} onChange={(e) => setPlayer(e.target.value)} />
        <button type="button" className="btn small" onClick={find}>
          Find matches
        </button>
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {history && (
        <ol className="rk-history" aria-label={`${history.name}'s matches`}>
          {history.rows.map((h) => (
            <CorrectRow key={h.matchId} h={h} player={history} onDone={find} />
          ))}
        </ol>
      )}
    </section>
  );
}

function CorrectRow({ h, player, onDone }: { h: ProfileHistoryPoint; player: { id: string; name: string }; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = async (kind: "flip" | "void") => {
    const winner = h.won ? h.opponent.id : player.id;
    if (kind === "flip" && !winner) {
      setError("The other player is hidden, so the winner can't be changed from here. Void it, or ask them to appeal.");
      return;
    }
    const r = await correctOnServer(h.matchId, kind === "void" ? { kind: "void", reason } : { kind: "change-winner", winner: winner!, reason }, { token: tokenNow() });
    setError(r.ok ? null : r.status === 403 ? "Only the owner or a manager of the venue where this was played can change it." : r.message);
    if (r.ok) {
      setOpen(false);
      onDone();
    }
  };
  return (
    <li className="rk-match">
      <span>
        {when(h.at)}: {player.name} {h.won ? "beat" : "lost to"} {h.opponent.name}
        {h.corrected && <span className="rk-pill accent"> Corrected</span>}
      </span>
      {open ? (
        <div className="rk-form-box">
          <label className="field">
            <span>Reason (kept on the record)</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </label>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="btn-row">
            <button type="button" className="btn small" onClick={() => send("flip")}>
              {h.won ? `${h.opponent.name} won` : `${player.name} won`}
            </button>
            <button type="button" className="btn small danger" onClick={() => send("void")}>
              Doesn&apos;t count
            </button>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="link-btn small" style={{ justifySelf: "start" }} onClick={() => setOpen(true)}>
          Correct this result
        </button>
      )}
    </li>
  );
}
