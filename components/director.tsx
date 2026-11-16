"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Balls, Logo, RoundBoard, RoundHead, Sights, StandingsList, WinnerBanner } from "@/components/ui";
import {
  addPlayer,
  adjustLives,
  livesForRating,
  payouts,
  removePlayer,
  reportWinner,
  setPaid,
  start,
  updateSettings,
  type Tournament,
} from "@/lib/engine";
import { cloudEnabled, fetchCloud, loadLocal, pushCloud, saveLocal, type Saved } from "@/lib/store";

type Tab = "round" | "players" | "payouts";
type Sync = "local" | "saving" | "live" | "offline";

export default function Director() {
  const { id } = useParams<{ id: string }>();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("players");
  const [toast, setToast] = useState<string | null>(null);
  const [sync, setSync] = useState<Sync>(cloudEnabled ? "saving" : "local");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const push = useCallback(async (t: Tournament, key: string) => {
    if (!cloudEnabled) return;
    setSync("saving");
    const result = await pushCloud(t, key);
    setSync(result === "ok" ? "live" : "offline");
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let local = loadLocal(id);
      const hashKey = new URLSearchParams(window.location.hash.slice(1)).get("k");
      // A co-director opening the director link on a second device.
      if (!local && hashKey) {
        const remote = await fetchCloud(id);
        if (remote) {
          local = { t: remote, key: hashKey, undo: [] };
          saveLocal(local);
        }
      }
      if (cancelled) return;
      setSaved(local);
      setLoaded(true);
      if (local) {
        setTab(local.t.status === "setup" ? "players" : "round");
        void push(local.t, local.key);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, push]);

  const commit = useCallback(
    (next: Saved) => {
      setSaved(next);
      saveLocal(next);
      void push(next.t, next.key);
    },
    [push],
  );

  const apply = useCallback(
    (fn: (t: Tournament) => Tournament, opts: { undoable?: boolean } = {}) => {
      if (!saved) return false;
      try {
        const t = fn(saved.t);
        commit({ ...saved, t, undo: opts.undoable === false ? saved.undo : [...saved.undo, saved.t] });
        return true;
      } catch (e) {
        say(e instanceof Error ? e.message : "Something went wrong");
        return false;
      }
    },
    [saved, commit, say],
  );

  const undo = () => {
    if (!saved || saved.undo.length === 0) return;
    const prev = saved.undo[saved.undo.length - 1];
    commit({ ...saved, t: { ...prev, updatedAt: Date.now() }, undo: saved.undo.slice(0, -1) });
    say("Undone");
  };

  const share = async (kind: "live" | "director") => {
    if (!saved) return;
    const link =
      kind === "live"
        ? `${window.location.origin}/live/${saved.t.id}`
        : `${window.location.origin}/t/${saved.t.id}#k=${saved.key}`;
    try {
      if (kind === "live" && navigator.share) {
        await navigator.share({ title: saved.t.name, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      say(kind === "live" ? "Live link copied" : "Director link copied. Keep it private");
    } catch {
      say(link);
    }
  };

  if (!loaded) return <main className="app" />;

  if (!saved) {
    return (
      <main className="app">
        <header className="top">
          <Logo />
        </header>
        <div className="content">
          <p className="empty">
            This tournament isn&apos;t saved on this device. Open it on the phone that created it, or use the director
            link.
          </p>
          <Link className="btn" href="/">
            Back to start
          </Link>
        </div>
      </main>
    );
  }

  const t = saved.t;
  const syncLabel: Record<Sync, string> = {
    local: "On this device",
    saving: "Saving",
    live: "Live",
    offline: "Offline, saved here",
  };

  return (
    <main className="app">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <span className={`live-dot${sync === "live" ? "" : " off"}`}>{syncLabel[sync]}</span>
          <button className="icon-btn" onClick={undo} disabled={saved.undo.length === 0}>
            Undo
          </button>
          <button className="icon-btn" onClick={() => share("live")} aria-label="Share the live view link">
            Share
          </button>
        </div>
      </header>

      <div className="content">
        <RoundHead t={t} />
        <Sights />
        {tab === "round" && <RoundTab t={t} apply={apply} goPlayers={() => setTab("players")} />}
        {tab === "players" && <PlayersTab t={t} apply={apply} say={say} goRound={() => setTab("round")} />}
        {tab === "payouts" && <PayoutsTab t={t} apply={apply} share={share} />}
      </div>

      <nav className="tabs" aria-label="Sections">
        {(["round", "players", "payouts"] as Tab[]).map((x) => (
          <button key={x} onClick={() => setTab(x)} aria-current={tab === x ? "page" : undefined}>
            {x === "round" ? "Round" : x === "players" ? `Players (${t.players.length})` : "Payouts"}
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

type Apply = (fn: (t: Tournament) => Tournament, opts?: { undoable?: boolean }) => boolean;

function RoundTab({ t, apply, goPlayers }: { t: Tournament; apply: Apply; goPlayers: () => void }) {
  if (t.status === "setup") {
    return (
      <div className="stack">
        <p className="empty">Add your players, then start the first round.</p>
        <button className="btn" onClick={goPlayers}>
          Go to players
        </button>
      </div>
    );
  }
  return (
    <div className="stack">
      <WinnerBanner t={t} />
      <RoundBoard t={t} onReport={(matchId, winnerId) => apply((x) => reportWinner(x, matchId, winnerId))} />
      <span className="label muted">Standings</span>
      <StandingsList t={t} />
    </div>
  );
}

function PlayersTab({
  t,
  apply,
  say,
  goRound,
}: {
  t: Tournament;
  apply: Apply;
  say: (m: string) => void;
  goRound: () => void;
}) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState("");
  const [lives, setLives] = useState(3);
  const [livesTouched, setLivesTouched] = useState(false);
  const [paid, setPaid_] = useState(true);
  const nameRef = useRef<HTMLInputElement>(null);

  const ratingNum = rating.trim() === "" ? null : Number(rating);
  const shownLives = livesTouched ? lives : livesForRating(ratingNum);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = apply((x) =>
      addPlayer(x, { name, rating: ratingNum != null && !Number.isNaN(ratingNum) ? ratingNum : null, lives: shownLives, paid }),
    );
    if (!ok) return;
    if (t.status === "running") say(`${name.trim()} joins from the next round`);
    setName("");
    setRating("");
    setLivesTouched(false);
    nameRef.current?.focus();
  };

  const step = (d: number) => {
    setLives(Math.max(1, shownLives + d));
    setLivesTouched(true);
  };

  return (
    <div className="stack">
      {t.status === "setup" && (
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

      {t.status !== "done" && (
        <form className="card" onSubmit={add}>
          <span className="label">{t.status === "running" ? "Late entry" : "Add a player"}</span>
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
          <div className="grid-2">
            <label className="field">
              <span>Fargo rating (optional)</span>
              <input
                className="input"
                inputMode="numeric"
                value={rating}
                onChange={(e) => {
                  setRating(e.target.value.replace(/[^0-9]/g, ""));
                  setLivesTouched(false);
                }}
              />
            </label>
            <div className="field">
              <span>Lives</span>
              <div className="stepper">
                <button type="button" onClick={() => step(-1)} aria-label="One less life">
                  −
                </button>
                <span aria-live="polite">{shownLives}</span>
                <button type="button" onClick={() => step(1)} aria-label="One more life">
                  +
                </button>
              </div>
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid_(e.target.checked)} />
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

function NumberField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
}) {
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

function PayoutsTab({
  t,
  apply,
  share,
}: {
  t: Tournament;
  apply: Apply;
  share: (kind: "live" | "director") => void;
}) {
  const p = payouts(t);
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
      <NumberField label="Tables" value={t.tables} onCommit={(n) => apply((x) => updateSettings(x, { tables: n }))} />

      <span className="label muted">Links</span>
      <div className="grid-2">
        <button className="btn" onClick={() => share("live")}>
          Share live view
        </button>
        <button className="btn" onClick={() => share("director")}>
          Copy director link
        </button>
      </div>
      {!cloudEnabled && (
        <p className="small muted">
          The live view only works on this device until the database is connected. See the README.
        </p>
      )}
    </div>
  );
}
