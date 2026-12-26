"use client";

// Practice (/practice, issue #293): the drill library, logging a practice
// session, and progress per drill. A player who isn't signed in can read the
// built-in drills; making drills, logging and progress need a sign-in, since
// they are kept on the player's account (D-A2-01). "Your data" downloads or
// deletes all of it (components/practice-data.tsx).

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { SiteHeader } from "@/components/site-nav";
import DataTab from "@/components/practice-data";
import { LEVELS, SCORE_KINDS, SKILLS, library, type DrillProgress, type LibraryDrill } from "@runout/domain/drills";
import type { DrillReply, LibraryReply, ProgressReply, SessionReply, SessionsReply, ShareReply } from "@runout/api/contract";
import { drillPath, practiceCall, type PracticeResult } from "@/lib/practice-api";
import { practiceToken } from "@/lib/practice-auth";
import {
  KIND_NAMES,
  LEVEL_NAMES,
  MAX_ROWS,
  SKILL_NAMES,
  TREND_WORDS,
  averageLabel,
  drillBody,
  drillForm,
  emptyDrillForm,
  localDay,
  rowOfField,
  scoreLabel,
  sessionBody,
  sessionForm,
  shareUrl,
  sparkline,
  valueHint,
  type DrillForm,
  type SessionForm,
} from "@/lib/practice-view";
import "@/app/practice.css";

type Tab = "library" | "log" | "progress" | "data";
type Errors = Record<string, string>;

const TAB_NAMES: Record<Tab, string> = { library: "Drills", log: "Log practice", progress: "Progress", data: "Your data" };

/** Field errors from a refused call, by field path, plus one message for the form. */
function errorsOf(result: PracticeResult<unknown>): Errors {
  if (result.ok) return {};
  const out: Errors = { "": result.error.message };
  for (const f of result.error.fields) out[f.path] = f.message;
  return out;
}

/** Signed in (a token), signed out (null), or still reading (undefined). */
function useToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    practiceToken().then((t) => live && setToken(t));
    return () => {
      live = false;
    };
  }, []);
  return token;
}

export default function Practice() {
  const token = useToken();
  const [tab, setTab] = useState<Tab>("library");
  const [drills, setDrills] = useState<LibraryDrill[]>(() => library([]));
  const [problem, setProblem] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!token) return;
    const r = await practiceCall<LibraryReply>("GET", "/drills", { token });
    if (r.ok) setDrills(r.data.drills);
    setProblem(r.ok ? null : r.error.message);
  }, [token]);
  useEffect(() => {
    // Reading the library is the page's first sync with the server once a sign-in is known.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return (
    <main className="app wide">
      <SiteHeader />
      <div className="content stack">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Practice</span>
          <h1 className="title">Drills and progress</h1>
        </div>
        {token === null && (
          <p className="banner" role="status">
            <Link href="/account/sign-in">Sign in</Link> to Runout to make your own drills, log practice, see your progress and download or delete your practice data. The built-in drills are open to everyone.
          </p>
        )}
        {problem && (
          <p className="banner warn" role="alert">
            {problem}
          </p>
        )}
        <nav className="practice-tabs" aria-label="Practice">
          {(["library", "log", "progress", "data"] as const).map((t) => (
            <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)} disabled={t !== "library" && !token}>
              {TAB_NAMES[t]}
            </button>
          ))}
        </nav>
        {tab === "library" && <LibraryTab drills={drills} token={token ?? null} onChange={reload} />}
        {tab === "log" && token && <LogTab drills={drills} token={token} />}
        {tab === "progress" && token && <ProgressTab token={token} />}
        {tab === "data" && token && <DataTab token={token} onDeleted={reload} />}
      </div>
    </main>
  );
}

function LibraryTab({ drills, token, onChange }: { drills: LibraryDrill[]; token: string | null; onChange: () => Promise<void> }) {
  const [skill, setSkill] = useState<string>("all");
  const [editing, setEditing] = useState<LibraryDrill | "new" | null>(null);
  const shown = drills.filter((d) => skill === "all" || d.skill === skill);
  const filterId = useId();
  return (
    <section className="stack" aria-label="Drills">
      <div className="practice-bar">
        <label className="field practice-filter" htmlFor={filterId}>
          <span>Skill</span>
          <select id={filterId} value={skill} onChange={(e) => setSkill(e.target.value)}>
            <option value="all">All skills</option>
            {SKILLS.map((s) => (
              <option key={s} value={s}>
                {SKILL_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
        {token && editing === null && (
          <button type="button" className="btn primary" onClick={() => setEditing("new")}>
            New drill
          </button>
        )}
      </div>
      {editing !== null && token && (
        <DrillEditor
          drill={editing === "new" ? null : editing}
          token={token}
          onDone={async (changed) => {
            setEditing(null);
            if (changed) await onChange();
          }}
        />
      )}
      {shown.length === 0 && <p className="empty">No drills for this skill yet.</p>}
      <ul className="list practice-list">
        {shown.map((d) => (
          <DrillCard key={d.id} drill={d} token={token} onEdit={() => setEditing(d)} onChange={onChange} />
        ))}
      </ul>
    </section>
  );
}

function DrillCard({ drill, token, onEdit, onChange }: { drill: LibraryDrill; token: string | null; onEdit: () => void; onChange: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = drill.kind === "custom";
  const remove = async () => {
    const r = await practiceCall("DELETE", drillPath(drill.id), { token });
    if (!r.ok) return setError(r.error.message);
    await onChange();
  };
  return (
    <li className="card stack practice-drill">
      <div className="person-top">
        <h2 className="practice-name">{drill.name}</h2>
        <span className={`practice-pill ${own ? "accent" : "quiet"}`}>{own ? (drill.shared ? "Yours, shared" : "Yours") : "Built in"}</span>
      </div>
      <span className="small muted">
        {SKILL_NAMES[drill.skill]} · {LEVEL_NAMES[drill.level]} · {drill.scoreKind === "time" ? KIND_NAMES.time : drill.scoreKind === "count" ? `${drill.outOf} tries` : `Out of ${drill.outOf} points`}
      </span>
      <p className="practice-text">{drill.setup}</p>
      {drill.goal && <p className="small">{drill.goal}</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {own && token && !asking && (
        <div className="btn-row">
          <button type="button" className="btn small" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="btn small" onClick={() => setSharing((s) => !s)} aria-expanded={sharing}>
            Share
          </button>
          <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
            Delete
          </button>
        </div>
      )}
      {asking && (
        <div className="stack" role="group" aria-label={`Delete ${drill.name}?`}>
          <p className="small">Delete {drill.name}? Your past scores for it stay in your sessions and progress.</p>
          <div className="btn-row">
            <button type="button" className="btn small danger" onClick={remove}>
              Delete drill
            </button>
            <button type="button" className="btn small" onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {sharing && token && <ShareBox drill={drill} token={token} onChange={onChange} />}
    </li>
  );
}

function ShareBox({ drill, token, onChange }: { drill: LibraryDrill; token: string; onChange: () => Promise<void> }) {
  const [link, setLink] = useState<string | null>(null);
  const [note, setNote] = useState<string>("");
  const set = async (shared: boolean, newLink = false) => {
    const r = await practiceCall<ShareReply>("PUT", `${drillPath(drill.id)}/share`, { token, body: { shared, newLink } });
    if (!r.ok) return setNote(r.error.message);
    setLink(r.data.token ? shareUrl(window.location.origin, r.data.token) : null);
    setNote(r.data.token ? (newLink ? "New link made. The old one no longer works." : "Anyone with this link can see the drill and save a copy.") : "Sharing is off. The link no longer works.");
    await onChange();
  };
  useEffect(() => {
    // Opening the box reads the drill's link: turning sharing on keeps any link it already has.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (drill.shared) void set(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="stack practice-share">
      {link ? (
        <>
          <input className="practice-link" readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
          <div className="btn-row">
            <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(link).then(() => setNote("Link copied."))}>
              Copy link
            </button>
            <button type="button" className="btn small" onClick={() => set(true, true)}>
              Make a new link
            </button>
            <button type="button" className="btn small" onClick={() => set(false)}>
              Stop sharing
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn small primary" onClick={() => set(true)}>
          Turn on a share link
        </button>
      )}
      <p className="small muted" role="status">
        {note || "Shared drills show only the drill, never your name or your scores."}
      </p>
    </div>
  );
}

function DrillEditor({ drill, token, onDone }: { drill: LibraryDrill | null; token: string; onDone: (changed: boolean) => Promise<void> }) {
  const [form, setForm] = useState<DrillForm>(() => (drill ? drillForm(drill) : emptyDrillForm()));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const set = (k: keyof DrillForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    setSaving(true);
    const r = drill
      ? await practiceCall<DrillReply>("PUT", drillPath(drill.id), { token, body: drillBody(form) })
      : await practiceCall<DrillReply>("POST", "/drills", { token, body: drillBody(form) });
    setSaving(false);
    if (r.ok) return onDone(true);
    setErrors(errorsOf(r));
  };
  const field = (k: keyof DrillForm, label: string, input: React.ReactNode) => (
    <label className="field">
      <span>{label}</span>
      {input}
      {errors[k] && (
        <span className="field-error" id={`err-${k}`}>
          {errors[k]}
        </span>
      )}
    </label>
  );
  const aria = (k: keyof DrillForm) => ({ "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `err-${k}` : undefined });
  return (
    <form
      className="card stack"
      aria-label={drill ? `Edit ${drill.name}` : "New drill"}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="practice-name">{drill ? `Edit ${drill.name}` : "New drill"}</h2>
      {field("name", "Name", <input ref={first} value={form.name} onChange={set("name")} maxLength={60} {...aria("name")} />)}
      {field("setup", "How to set it up and play it", <textarea rows={4} value={form.setup} onChange={set("setup")} maxLength={1000} {...aria("setup")} />)}
      {field("goal", "Goal (optional)", <input value={form.goal} onChange={set("goal")} maxLength={300} {...aria("goal")} />)}
      <div className="practice-row">
        {field(
          "skill",
          "Skill",
          <select value={form.skill} onChange={set("skill")} {...aria("skill")}>
            {SKILLS.map((s) => (
              <option key={s} value={s}>
                {SKILL_NAMES[s]}
              </option>
            ))}
          </select>,
        )}
        {field(
          "level",
          "Level",
          <select value={form.level} onChange={set("level")} {...aria("level")}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {LEVEL_NAMES[l]}
              </option>
            ))}
          </select>,
        )}
      </div>
      <div className="practice-row">
        {field(
          "scoreKind",
          "Scored by",
          <select value={form.scoreKind} onChange={set("scoreKind")} {...aria("scoreKind")}>
            {SCORE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_NAMES[k]}
              </option>
            ))}
          </select>,
        )}
        {form.scoreKind !== "time" &&
          field("outOf", form.scoreKind === "count" ? "Tries" : "Most points", <input inputMode="numeric" value={form.outOf} onChange={set("outOf")} {...aria("outOf")} />)}
      </div>
      {errors[""] && !Object.keys(errors).some((k) => k !== "") && (
        <p className="field-error" role="alert">
          {errors[""]}
        </p>
      )}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? "Saving" : drill ? "Save changes" : "Add drill"}
        </button>
        <button type="button" className="btn" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

let rowKey = 0;
const newRow = (drillId = "") => ({ key: `n${++rowKey}`, drillId, value: "" });

function LogTab({ drills, token }: { drills: LibraryDrill[]; token: string }) {
  const [sessions, setSessions] = useState<SessionReply[] | null>(null);
  const [editing, setEditing] = useState<SessionReply | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await practiceCall<SessionsReply>("GET", "/sessions", { token });
    if (r.ok) setSessions(r.data.sessions);
    setError(r.ok ? null : r.error.message);
  }, [token]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  const remove = async (s: SessionReply) => {
    const r = await practiceCall("DELETE", `/sessions/${s.id}`, { token });
    if (!r.ok) return setError(r.error.message);
    await load();
  };
  return (
    <section className="stack" aria-label="Log practice">
      {editing === null && (
        <button type="button" className="btn primary" onClick={() => setEditing("new")}>
          Log a session
        </button>
      )}
      {editing !== null && (
        <SessionEditor
          session={editing === "new" ? null : editing}
          drills={drills}
          token={token}
          onDone={async (changed) => {
            setEditing(null);
            if (changed) await load();
          }}
        />
      )}
      {error && (
        <p className="banner warn" role="alert">
          {error}
        </p>
      )}
      {sessions === null && <p className="empty">Loading</p>}
      {sessions?.length === 0 && <p className="empty">No practice logged yet. Log a session to start your progress.</p>}
      <ul className="list practice-list" aria-label="Your sessions">
        {sessions?.map((s) => (
          <SessionCard key={s.id} session={s} onEdit={() => setEditing(s)} onDelete={() => remove(s)} />
        ))}
      </ul>
    </section>
  );
}

function SessionCard({ session, onEdit, onDelete }: { session: SessionReply; onEdit: () => void; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <li className="card stack">
      <h2 className="practice-name">{new Date(`${session.practisedOn}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</h2>
      <ul className="practice-scores">
        {session.scores.map((s, i) => (
          <li key={i}>
            <span>{s.drillName}</span> <strong>{scoreLabel(s)}</strong>
          </li>
        ))}
      </ul>
      {session.notes && <p className="small practice-text">{session.notes}</p>}
      {!asking ? (
        <div className="btn-row">
          <button type="button" className="btn small" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
            Delete
          </button>
        </div>
      ) : (
        <div className="btn-row" role="group" aria-label="Delete this session?">
          <span className="small">Delete this session and its scores?</span>
          <button type="button" className="btn small danger" onClick={onDelete}>
            Delete session
          </button>
          <button type="button" className="btn small" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </div>
      )}
    </li>
  );
}

function SessionEditor({ session, drills, token, onDone }: { session: SessionReply | null; drills: LibraryDrill[]; token: string; onDone: (changed: boolean) => Promise<void> }) {
  const [form, setForm] = useState<SessionForm>(() => (session ? sessionForm(session) : { practisedOn: localDay(new Date()), notes: "", rows: [newRow()] }));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const byId = useMemo(() => new Map(drills.map((d) => [d.id, d])), [drills]);
  const setRow = (key: string, change: Partial<{ drillId: string; value: string }>) => setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...change } : r)) }));
  const save = async () => {
    setSaving(true);
    const body = sessionBody(form, drills);
    const r = session ? await practiceCall<SessionReply>("PUT", `/sessions/${session.id}`, { token, body }) : await practiceCall<SessionReply>("POST", "/sessions", { token, body });
    setSaving(false);
    if (r.ok) return onDone(true);
    const found = errorsOf(r);
    // Field paths for scores name the row ("scores.1.value"); show them under that row.
    for (const path of Object.keys(found)) {
      const key = rowOfField(path, form);
      if (key) found[key] = found[path];
    }
    setErrors(found);
  };
  return (
    <form
      className="card stack"
      aria-label={session ? "Edit session" : "Log a session"}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="practice-name">{session ? "Edit session" : "Log a session"}</h2>
      <label className="field">
        <span>Day</span>
        <input type="date" value={form.practisedOn} onChange={(e) => setForm((f) => ({ ...f, practisedOn: e.target.value }))} aria-invalid={errors.practisedOn ? true : undefined} />
        {errors.practisedOn && <span className="field-error">{errors.practisedOn}</span>}
      </label>
      {form.rows.map((row, i) => {
        const d = byId.get(row.drillId);
        return (
          <fieldset key={row.key} className="practice-score-row">
            <legend className="small muted">Score {i + 1}</legend>
            <label className="field">
              <span>Drill</span>
              <select value={row.drillId} onChange={(e) => setRow(row.key, { drillId: e.target.value })}>
                <option value="">Pick a drill</option>
                {row.drillId && !d && <option value={row.drillId}>A deleted drill (remove this score)</option>}
                {drills.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{d ? valueHint(d) : "Score"}</span>
              <input inputMode="decimal" value={row.value} onChange={(e) => setRow(row.key, { value: e.target.value })} aria-invalid={errors[row.key] ? true : undefined} />
            </label>
            {errors[row.key] && <span className="field-error">{errors[row.key]}</span>}
            <button type="button" className="link-btn" onClick={() => setForm((f) => ({ ...f, rows: f.rows.filter((r) => r.key !== row.key) }))} aria-label={`Remove score ${i + 1}`}>
              Remove
            </button>
          </fieldset>
        );
      })}
      {form.rows.length < MAX_ROWS && (
        <button type="button" className="btn small" onClick={() => setForm((f) => ({ ...f, rows: [...f.rows, newRow()] }))}>
          Add another drill
        </button>
      )}
      {errors.scores && <p className="field-error">{errors.scores}</p>}
      <label className="field">
        <span>Notes (optional)</span>
        <textarea rows={2} value={form.notes} maxLength={500} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        {errors.notes && <span className="field-error">{errors.notes}</span>}
      </label>
      {errors[""] && (
        <p className="field-error" role="alert">
          {errors[""]}
        </p>
      )}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? "Saving" : session ? "Save changes" : "Save session"}
        </button>
        <button type="button" className="btn" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProgressTab({ token }: { token: string }) {
  const [drills, setDrills] = useState<DrillProgress[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    practiceCall<ProgressReply>("GET", "/progress", { token }).then((r) => {
      if (!live) return;
      if (r.ok) setDrills(r.data.drills);
      else setError(r.error.message);
    });
    return () => {
      live = false;
    };
  }, [token]);
  if (error)
    return (
      <p className="banner warn" role="alert">
        {error}
      </p>
    );
  if (!drills) return <p className="empty">Loading</p>;
  if (drills.length === 0) return <p className="empty">No scores yet. Log a session and your progress shows here.</p>;
  return (
    <ul className="list practice-list" aria-label="Progress by drill">
      {drills.map((p) => (
        <li key={`${p.drillId}:${p.drillName}`} className="card stack">
          <div className="person-top">
            <h2 className="practice-name">{p.drillName}</h2>
            <span className={`practice-pill ${p.trend === "up" ? "ok" : p.trend === "down" ? "warn" : "quiet"}`}>{TREND_WORDS[p.trend]}</span>
          </div>
          <dl className="practice-stats">
            <div>
              <dt>Tries</dt>
              <dd>{p.tries}</dd>
            </div>
            <div>
              <dt>Best</dt>
              <dd>{scoreLabel({ ...p, value: p.best })}</dd>
            </div>
            <div>
              <dt>Latest</dt>
              <dd>{scoreLabel({ ...p, value: p.latest })}</dd>
            </div>
            <div>
              <dt>Recent average</dt>
              <dd>{averageLabel(p.scoreKind, p.recentAverage)}</dd>
            </div>
          </dl>
          {p.points.length > 1 && (
            <svg className="practice-line" viewBox="-2 -2 124 36" role="img" aria-label={`${p.drillName}: ${p.points.length} scores, ${TREND_WORDS[p.trend].toLowerCase()}`}>
              <polyline points={sparkline(p.points, p.scoreKind)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
          )}
        </li>
      ))}
    </ul>
  );
}
