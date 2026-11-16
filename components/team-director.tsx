"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logo, Sights, formatDate } from "@/components/ui";
import {
  addTeam,
  money,
  recordPayment,
  removeTeam,
  setWithdrawn,
  teamSl,
  teamStatus,
  toPublic,
  updateEvent,
  updateTeam,
  validateTeam,
  type Team,
  type TeamEvent,
  type TeamInput,
  type TeamStatus,
} from "@/lib/teams";
import { cloudEnabled, fetchPrivate, loadLocal, pushCloud, saveLocal, type Saved } from "@/lib/store";

type Tab = "teams" | "money" | "settings";
type Sync = "local" | "saving" | "live" | "offline";
type Apply = (fn: (e: TeamEvent) => TeamEvent) => boolean;

const STATUS: Record<TeamStatus, { label: string; cls: string }> = {
  paid: { label: "Paid in full", cls: "ok" },
  deposit: { label: "Deposit paid", cls: "win" },
  pending: { label: "No deposit yet", cls: "warn" },
  withdrawn: { label: "Withdrawn", cls: "" },
};

export default function TeamDirector() {
  const { id } = useParams<{ id: string }>();
  const [saved, setSaved] = useState<Saved<TeamEvent> | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("teams");
  const [toast, setToast] = useState<string | null>(null);
  const [sync, setSync] = useState<Sync>(cloudEnabled ? "saving" : "local");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const push = useCallback(async (e: TeamEvent, key: string) => {
    if (!cloudEnabled) return;
    setSync("saving");
    // The public gets the stripped copy. The full copy is stored behind the key.
    const result = await pushCloud(toPublic(e), key, e);
    setSync(result === "ok" ? "live" : "offline");
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let local = loadLocal<TeamEvent>(id);
      const hashKey = new URLSearchParams(window.location.hash.slice(1)).get("k");
      if (!local && hashKey) {
        const remote = await fetchPrivate<TeamEvent>(id, hashKey);
        if (remote) {
          local = { t: remote, key: hashKey, undo: [] };
          saveLocal(local);
        }
      }
      if (cancelled) return;
      setSaved(local);
      setLoaded(true);
      if (local) void push(local.t, local.key);
    })();
    return () => {
      cancelled = true;
    };
  }, [id, push]);

  const commit = useCallback(
    (next: Saved<TeamEvent>) => {
      setSaved(next);
      saveLocal(next);
      void push(next.t, next.key);
    },
    [push],
  );

  const apply: Apply = useCallback(
    (fn) => {
      if (!saved) return false;
      try {
        commit({ ...saved, t: fn(saved.t), undo: [...saved.undo, saved.t] });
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

  const share = async (kind: "public" | "director") => {
    if (!saved) return;
    const link =
      kind === "public"
        ? `${window.location.origin}/live/${saved.t.id}`
        : `${window.location.origin}/team/${saved.t.id}#k=${saved.key}`;
    try {
      if (kind === "public" && navigator.share) {
        await navigator.share({ title: saved.t.name, url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      say(kind === "public" ? "Sign-up page link copied" : "Director link copied. Keep it private");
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
            This event isn&apos;t saved on this device. Open it on the phone that created it, or use the director link.
          </p>
          <Link className="btn" href="/">
            Back to start
          </Link>
        </div>
      </main>
    );
  }

  const e = saved.t;
  const m = money(e);
  const syncLabel: Record<Sync, string> = { local: "On this device", saving: "Saving", live: "Live", offline: "Offline, saved here" };

  return (
    <main className="app">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <span className={`live-dot${sync === "live" ? "" : " off"}`}>{syncLabel[sync]}</span>
          <button className="icon-btn" onClick={undo} disabled={saved.undo.length === 0}>
            Undo
          </button>
          <button className="icon-btn" onClick={() => share("public")} aria-label="Share the public sign-up page">
            Share
          </button>
        </div>
      </header>

      <div className="content">
        <div className="round-head">
          <div className="stack" style={{ gap: 2 }}>
            <span className="eyebrow">
              {e.name}
              {e.date ? ` · ${formatDate(e.date)}` : ""}
            </span>
            <h1 className="title">Registration</h1>
          </div>
          <div className="stats">
            <span>
              <strong>{m.secured}</strong> of {e.maxTeams} spots
            </span>
            <span>
              <strong>${m.collected}</strong> in
            </span>
          </div>
        </div>
        <Sights />
        {tab === "teams" && <TeamsTab e={e} apply={apply} say={say} />}
        {tab === "money" && <MoneyTab e={e} apply={apply} />}
        {tab === "settings" && <SettingsTab e={e} apply={apply} share={share} />}
      </div>

      <nav className="tabs" aria-label="Sections">
        {(["teams", "money", "settings"] as Tab[]).map((x) => (
          <button key={x} onClick={() => setTab(x)} aria-current={tab === x ? "page" : undefined}>
            {x === "teams" ? `Teams (${e.teams.filter((t) => !t.withdrawn).length})` : x === "money" ? "Money" : "Settings"}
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

type Draft = { name: string; captain: string; contact: string; notes: string; players: { name: string; sl: string }[] };

const blankDraft = (size: number): Draft => ({
  name: "",
  captain: "",
  contact: "",
  notes: "",
  players: Array.from({ length: size }, () => ({ name: "", sl: "" })),
});

const draftFrom = (t: Team): Draft => ({
  name: t.name,
  captain: t.captain,
  contact: t.contact,
  notes: t.notes,
  players: t.players.map((p) => ({ name: p.name, sl: String(p.sl) })),
});

const toInput = (d: Draft): TeamInput => ({
  name: d.name,
  captain: d.captain,
  contact: d.contact,
  notes: d.notes,
  players: d.players.map((p) => ({ name: p.name, sl: p.sl === "" ? NaN : Number(p.sl) })),
});

function TeamForm({
  e,
  editing,
  onDone,
  apply,
}: {
  e: TeamEvent;
  editing: Team | null;
  onDone: () => void;
  apply: Apply;
}) {
  const [d, setD] = useState<Draft>(editing ? draftFrom(editing) : blankDraft(e.teamSize));
  const [pay, setPay] = useState<number>(0);
  const [tried, setTried] = useState(false);
  const input = toInput(d);
  const total = teamSl(input);
  const over = total > e.slCap;
  const errors = validateTeam(e, input, editing?.id);

  const setPlayer = (i: number, patch: Partial<{ name: string; sl: string }>) =>
    setD({ ...d, players: d.players.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setTried(true);
    if (errors.length) return;
    const ok = editing ? apply((x) => updateTeam(x, editing.id, input)) : apply((x) => addTeam(x, input, pay));
    if (ok) onDone();
  };

  return (
    <form className="card" onSubmit={submit}>
      <span className="label">{editing ? "Edit team" : "New team"}</span>
      <label className="field">
        <span>Team name</span>
        <input className="input" value={d.name} onChange={(x) => setD({ ...d, name: x.target.value })} autoComplete="off" />
      </label>
      {d.players.map((p, i) => (
        <div key={i} className="player-row">
          <label className="field">
            <span>Player {i + 1}</span>
            <input
              className="input"
              value={p.name}
              onChange={(x) => setPlayer(i, { name: x.target.value })}
              autoComplete="off"
              autoCapitalize="words"
            />
          </label>
          <label className="field">
            <span>SL</span>
            <input
              className="input"
              inputMode="numeric"
              value={p.sl}
              onChange={(x) => setPlayer(i, { sl: x.target.value.replace(/[^0-9]/g, "").slice(0, 1) })}
            />
          </label>
        </div>
      ))}
      <div className="money" role="status">
        <span>Combined skill level</span>
        <b style={{ color: over ? "var(--warn)" : undefined }}>
          {total || 0} / {e.slCap}
        </b>
      </div>
      <div className="grid-2">
        <label className="field">
          <span>Captain (private)</span>
          <input className="input" value={d.captain} onChange={(x) => setD({ ...d, captain: x.target.value })} autoComplete="off" />
        </label>
        <label className="field">
          <span>Phone or email (private)</span>
          <input className="input" value={d.contact} onChange={(x) => setD({ ...d, contact: x.target.value })} autoComplete="off" />
        </label>
      </div>
      <label className="field">
        <span>Notes (private)</span>
        <input className="input" value={d.notes} onChange={(x) => setD({ ...d, notes: x.target.value })} autoComplete="off" />
      </label>
      {!editing && (
        <div className="field">
          <span>Paid today</span>
          <div className="seg" role="group" aria-label="Paid today">
            {[
              { v: 0, label: "Nothing" },
              { v: e.deposit, label: `Deposit $${e.deposit}` },
              { v: e.teamFee, label: `Full $${e.teamFee}` },
            ].map((o) => (
              <button key={o.label} type="button" aria-pressed={pay === o.v} onClick={() => setPay(o.v)}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {tried && errors.length > 0 && (
        <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
          {errors[0]}
        </p>
      )}
      <div className="confirm">
        <button className="btn primary" type="submit">
          {editing ? "Save team" : "Add team"}
        </button>
        <button className="btn" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function TeamCard({ e, t, apply, onEdit }: { e: TeamEvent; t: Team; apply: Apply; onEdit: () => void }) {
  const status = teamStatus(e, t);
  const owes = e.teamFee - t.paid;
  const toDeposit = e.deposit - t.paid;
  return (
    <section className={`card${t.withdrawn ? " out" : ""}`} aria-label={t.name}>
      <div className="card-head">
        <strong style={{ fontSize: 17 }}>{t.name}</strong>
        <span className={`tag ${STATUS[status].cls}`}>{STATUS[status].label}</span>
      </div>
      <div className="roster">
        {t.players.map((p) => (
          <span key={p.name} className="chip">
            {p.name} <b>{p.sl}</b>
          </span>
        ))}
        <span className="chip total">
          SL <b>{teamSl(t)}</b>
        </span>
      </div>
      {(t.captain || t.contact || t.notes) && (
        <p className="small muted">{[t.captain && `Captain: ${t.captain}`, t.contact, t.notes].filter(Boolean).join(" · ")}</p>
      )}
      <div className="money">
        <span>
          Paid ${t.paid} of ${e.teamFee}
        </span>
        {owes > 0 && !t.withdrawn && <b style={{ color: "var(--warn)" }}>owes ${owes}</b>}
      </div>
      <div className="person-actions" style={{ flexWrap: "wrap" }}>
        {!t.withdrawn && toDeposit > 0 && (
          <button className="btn small primary" onClick={() => apply((x) => recordPayment(x, t.id, toDeposit))}>
            Take deposit ${toDeposit}
          </button>
        )}
        {!t.withdrawn && owes > 0 && toDeposit <= 0 && (
          <button className="btn small primary" onClick={() => apply((x) => recordPayment(x, t.id, owes))}>
            Take balance ${owes}
          </button>
        )}
        <button className="btn small" onClick={onEdit}>
          Edit
        </button>
        <button className="btn small danger" onClick={() => apply((x) => setWithdrawn(x, t.id, !t.withdrawn))}>
          {t.withdrawn ? "Reinstate" : "Withdraw"}
        </button>
        {t.paid === 0 && (
          <button className="btn small danger" onClick={() => apply((x) => removeTeam(x, t.id))}>
            Delete
          </button>
        )}
      </div>
    </section>
  );
}

function TeamsTab({ e, apply, say }: { e: TeamEvent; apply: Apply; say: (m: string) => void }) {
  const [form, setForm] = useState<"closed" | "new" | string>("closed");
  const m = money(e);
  const editing = form !== "closed" && form !== "new" ? (e.teams.find((t) => t.id === form) ?? null) : null;
  const order: TeamStatus[] = ["pending", "deposit", "paid", "withdrawn"];
  const teams = [...e.teams].sort(
    (a, b) => order.indexOf(teamStatus(e, a)) - order.indexOf(teamStatus(e, b)) || a.createdAt - b.createdAt,
  );

  if (form !== "closed") {
    return (
      <TeamForm
        key={form}
        e={e}
        editing={editing}
        apply={apply}
        onDone={() => {
          setForm("closed");
        }}
      />
    );
  }

  return (
    <div className="stack">
      <button
        className="btn primary"
        onClick={() => {
          if (m.spotsLeft === 0) say(`All ${e.maxTeams} spots are taken. New teams join the waiting list`);
          setForm("new");
        }}
      >
        Add a team
      </button>
      <p className="small muted">
        {m.spotsLeft} of {e.maxTeams} spots left
        {m.pending > 0 ? ` · ${m.pending} waiting on a deposit` : ""}
      </p>
      {teams.length === 0 && <p className="empty">No teams yet. A team holds a spot once its ${e.deposit} deposit is in.</p>}
      {teams.map((t) => (
        <TeamCard key={t.id} e={e} t={t} apply={apply} onEdit={() => setForm(t.id)} />
      ))}
    </div>
  );
}

function Num({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        inputMode="numeric"
        value={draft ?? String(value)}
        onChange={(x) => setDraft(x.target.value.replace(/[^0-9]/g, ""))}
        onBlur={() => {
          if (draft != null && draft !== "" && Number(draft) !== value) onCommit(Number(draft));
          setDraft(null);
        }}
      />
    </label>
  );
}

function Text({ label, value, onCommit, type = "text" }: { label: string; value: string; onCommit: (s: string) => void; type?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        type={type}
        value={draft ?? value}
        onChange={(x) => setDraft(x.target.value)}
        onBlur={() => {
          if (draft != null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
      />
    </label>
  );
}

function MoneyTab({ e, apply }: { e: TeamEvent; apply: Apply }) {
  const m = money(e);
  const full = e.maxTeams * e.teamFee;
  return (
    <div className="stack">
      <div className="card" style={{ gap: 0 }}>
        <div className="money big">
          <span>Collected so far</span>
          <b>${m.collected}</b>
        </div>
        <div className="money big">
          <span>Still owed by teams with a spot</span>
          <b>${m.outstanding}</b>
        </div>
      </div>

      <span className="label muted">Where you stand</span>
      <div className="list">
        <div className="money">
          <span>
            {m.secured} teams × ${e.teamFee}
          </span>
          <b>${m.committed}</b>
        </div>
        <div className="money">
          <span>Prizes</span>
          <b>−${m.prizeTotal}</b>
        </div>
        <div className="money">
          <span>Other costs</span>
          <b>−${e.otherCosts}</b>
        </div>
        <div className="money">
          <span>Left over today</span>
          <b style={{ color: m.margin < 0 ? "var(--warn)" : "var(--ok)" }}>
            {m.margin < 0 ? "−" : ""}${Math.abs(m.margin)}
          </b>
        </div>
      </div>
      <p className="small muted">
        You break even at {m.breakEvenTeams} teams. A full field of {e.maxTeams} brings in ${full}, leaving $
        {full - m.costs}.
      </p>

      <span className="label muted">Costs</span>
      <div className="grid-3">
        {e.prizes.map((p, i) => (
          <Num
            key={i}
            label={`${i + 1}${["st", "nd", "rd"][i] ?? "th"} prize ($)`}
            value={p}
            onCommit={(n) => apply((x) => updateEvent(x, { prizes: x.prizes.map((v, j) => (j === i ? n : v)) }))}
          />
        ))}
      </div>
      <Num label="Other costs: table time, door prizes, raffles ($)" value={e.otherCosts} onCommit={(n) => apply((x) => updateEvent(x, { otherCosts: n }))} />

      {m.owing.length > 0 && (
        <>
          <span className="label muted">Who owes what</span>
          <div className="list">
            {m.owing.map(({ team, owes }) => (
              <div key={team.id} className="list-row">
                <span>
                  <strong>{team.name}</strong>
                  {team.contact && <span className="small muted"> · {team.contact}</span>}
                </span>
                <span>${owes}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {m.heldFromWithdrawn > 0 && (
        <p className="small muted">You are holding ${m.heldFromWithdrawn} from teams that withdrew. It is not counted above.</p>
      )}
    </div>
  );
}

function SettingsTab({ e, apply, share }: { e: TeamEvent; apply: Apply; share: (kind: "public" | "director") => void }) {
  return (
    <div className="stack">
      <Text label="Event name" value={e.name} onCommit={(s) => apply((x) => updateEvent(x, { name: s }))} />
      <div className="grid-2">
        <Text label="Date" type="date" value={e.date} onCommit={(s) => apply((x) => updateEvent(x, { date: s }))} />
        <Text label="Start time" value={e.startTime} onCommit={(s) => apply((x) => updateEvent(x, { startTime: s }))} />
      </div>
      <Text label="Venue" value={e.venue} onCommit={(s) => apply((x) => updateEvent(x, { venue: s }))} />
      <Text label="Format, shown on the sign-up page" value={e.format} onCommit={(s) => apply((x) => updateEvent(x, { format: s }))} />
      <div className="grid-2">
        <Num label="Team fee ($)" value={e.teamFee} onCommit={(n) => apply((x) => updateEvent(x, { teamFee: n }))} />
        <Num label="Deposit ($)" value={e.deposit} onCommit={(n) => apply((x) => updateEvent(x, { deposit: n }))} />
        <Num label="Team cap" value={e.maxTeams} onCommit={(n) => apply((x) => updateEvent(x, { maxTeams: n }))} />
        <Num label="Max combined SL" value={e.slCap} onCommit={(n) => apply((x) => updateEvent(x, { slCap: n }))} />
      </div>
      <Text
        label="How to register, shown on the sign-up page"
        value={e.registerInfo}
        onCommit={(s) => apply((x) => updateEvent(x, { registerInfo: s }))}
      />
      <span className="label muted">Links</span>
      <div className="grid-2">
        <button className="btn" onClick={() => share("public")}>
          Share sign-up page
        </button>
        <button className="btn" onClick={() => share("director")}>
          Copy director link
        </button>
      </div>
      <p className="small muted">
        The sign-up page shows team names, players and skill levels. Captains, contacts, notes, payments and your
        budget stay private.
      </p>
      {!cloudEnabled && <p className="small muted">The sign-up page only works on this device until the database is connected.</p>}
    </div>
  );
}
