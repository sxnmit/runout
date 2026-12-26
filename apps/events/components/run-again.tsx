"use client";

// "Run this again" (docs/decisions/0045-run-this-again.md): the review screen for next week's
// event. Nothing is made, sent or saved until the director taps "Make the new event"; then the
// done screen says what was set up and gives the new director link for co-directors.

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  canRunAgain,
  CO_DIRECTORS,
  copiedSettings,
  isTeamEvent,
  LEFT_BEHIND,
  NOT_AGAIN,
  pickProblems,
  readCarried,
  runAgain,
  startOpen,
  suggestedDate,
  type AgainEvent,
  type DoneLine,
  type Found,
  type PickProblems,
} from "@runout/domain/director/run-again";
import { upgrade, type Tournament } from "@runout/domain/engine";
import { SiteHeader } from "@/components/site-nav";
import { formatDate } from "@/components/ui";
import { useHydrated } from "@/lib/hydrated";
import { directorLink, eventPath, todayHere, webReads, webRunAgain } from "@/lib/run-again";
import { browserRunAgainDeps } from "@/lib/run-again-browser";
import "@/app/run-again.css";

const NOT_HERE = "This event isn't on this device. Open it from its director link first, then run it again from there.";

type Done = { id: string; key: string; kind: "lives" | "team"; name: string; date: string; published: boolean; lines: DoneLine[] };

export default function RunAgain() {
  const { id } = useParams<{ id: string }>();
  const hydrated = useHydrated();
  const deps = useMemo(() => (hydrated ? browserRunAgainDeps() : null), [hydrated]);
  const source = useMemo<AgainEvent | null>(() => {
    const t = deps?.loadLocal(id)?.t ?? null;
    if (!t) return null;
    return isTeamEvent(t) ? t : upgrade(t as Tournament);
  }, [deps, id]);
  const day = hydrated ? todayHere() : "";
  const [done, setDone] = useState<Done | null>(null);

  if (!hydrated) return <main className="app" />;
  return (
    <main className="app">
      <SiteHeader />
      <div className="content">
        {done ? (
          <DoneCard done={done} />
        ) : !source ? (
          <Stop id={id} text={NOT_HERE} />
        ) : !canRunAgain(source, day) ? (
          <Stop id={id} text={NOT_AGAIN} back={source} />
        ) : (
          deps && <Review source={source} today={day} deps={deps} onDone={setDone} />
        )}
      </div>
    </main>
  );
}

function Stop({ id, text, back }: { id: string; text: string; back?: AgainEvent }) {
  return (
    <div className="stack">
      <h1 className="title">Run this again</h1>
      <p className="banner warn" role="alert">
        {text}
      </p>
      {back ? (
        <Link className="btn" href={eventPath(isTeamEvent(back) ? "team" : "lives", id)}>
          Back to {back.name}
        </Link>
      ) : (
        <Link className="btn" href="/">
          Your events
        </Link>
      )}
    </div>
  );
}

function Review({ source, today, deps, onDone }: { source: AgainEvent; today: string; deps: ReturnType<typeof browserRunAgainDeps>; onDone: (d: Done) => void }) {
  const kind = isTeamEvent(source) ? "team" : "lives";
  const [name, setName] = useState(source.name);
  const [date, setDate] = useState(() => suggestedDate(source.date, today));
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState(false);
  const [problems, setProblems] = useState<PickProblems>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copied = useMemo(() => copiedSettings(source), [source]);

  useEffect(() => {
    let live = true;
    void readCarried(webReads(deps), source).then((f) => {
      if (!live) return;
      setFound(f);
      setOpen(startOpen(f.carried));
    });
    return () => {
      live = false;
    };
  }, [deps, source]);

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!found || busy) return;
    const shown = pickProblems({ name, date }, today);
    setProblems(shown);
    if (shown.name || shown.date) {
      document.getElementById(shown.name ? "again-name" : "again-date")?.focus();
      return;
    }
    setBusy(true);
    setMessage(null);
    const r = await runAgain(webRunAgain(deps), source, { name, date, openSignups: open }, found.carried, today);
    setBusy(false);
    if (!r.ok) {
      setProblems(r.problems);
      setMessage(r.message);
      return;
    }
    onDone({ id: r.id, key: r.key, kind: r.kind, name: name.trim(), date: date.trim(), published: r.published, lines: [...found.unread.map((text) => ({ ok: false, text })), ...r.lines] });
  };

  const signups = found?.carried.signups ?? null;
  const hall = found?.carried.hall ?? null;
  const spots = signups && kind === "lives" ? (signups.cap == null ? "no limit" : `${signups.cap} spots`) : null;
  return (
    <div className="stack again">
      <div className="stack" style={{ gap: 2 }}>
        <span className="eyebrow">Run this again</span>
        <h1 className="title">Next {source.name}</h1>
        <p className="small muted">Same settings as {source.date ? formatDate(source.date) : "last time"}. Check them, pick the date, then make it.</p>
      </div>
      <form className="card stack" onSubmit={make} noValidate>
        <div className="field">
          <label htmlFor="again-name">Name</label>
          <input
            id="again-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={problems.name ? true : undefined}
            aria-describedby={problems.name ? "again-name-error" : undefined}
          />
          {problems.name && (
            <span id="again-name-error" className="field-error" role="alert">
              {problems.name}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="again-date">Date</label>
          <input
            id="again-date"
            className="input"
            type="date"
            min={today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={problems.date ? true : undefined}
            aria-describedby={problems.date ? "again-date-error" : "again-date-hint"}
          />
          {problems.date ? (
            <span id="again-date-error" className="field-error" role="alert">
              {problems.date}
            </span>
          ) : (
            <span id="again-date-hint" className="small muted">
              {date ? formatDate(date) : "Pick a day"}
            </span>
          )}
        </div>
        {found === null ? (
          <p className="small muted" role="status">
            Checking last time&apos;s sign-ups and hall
          </p>
        ) : (
          <>
            {signups && (
              <label className="again-switch">
                <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
                <span>
                  <strong>Open sign-ups as soon as it&apos;s made</strong>
                  <span className="small muted">{spots ? `${spots[0].toUpperCase()}${spots.slice(1)}, like last time` : "Teams ask for a spot, like last time"}</span>
                </span>
              </label>
            )}
            {hall && (
              <p className="small">
                At <strong>{hall.venueName}</strong>, like last time.
              </p>
            )}
            {found.unread.map((u) => (
              <p key={u} className="small again-warn">
                {u}
              </p>
            ))}
          </>
        )}
        {message && (
          <p className="small again-warn" role="alert">
            {message}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={found === null || busy} aria-busy={busy || undefined}>
          {busy ? "Making it" : "Make the new event"}
        </button>
        <Link className="btn" href={eventPath(kind, source.id)}>
          Back to {source.name}
        </Link>
      </form>
      <section className="stack" aria-labelledby="again-copied" style={{ gap: 6 }}>
        <h2 id="again-copied" className="label muted">
          Copied from last time
        </h2>
        <dl className="list again-copied">
          {copied.map((l) => (
            <div key={l.label} className="list-row">
              <dt>{l.label}</dt>
              <dd>
                <strong>{l.value}</strong>
              </dd>
            </div>
          ))}
        </dl>
        <p className="small muted">{LEFT_BEHIND}</p>
        <p className="small muted">{CO_DIRECTORS}</p>
      </section>
    </div>
  );
}

function DoneCard({ done }: { done: Done }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copiedNote, setCopiedNote] = useState<string | null>(null);
  useEffect(() => heading.current?.focus(), []);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(directorLink(window.location.origin, done.kind, done.id, done.key));
      setCopiedNote("Copied. Send it to your co-directors.");
    } catch {
      setCopiedNote("Couldn't copy here. Open the event and use Copy director link.");
    }
  };
  return (
    <div className="stack again">
      <div className="stack" style={{ gap: 2 }}>
        <span className="eyebrow">Run this again</span>
        <h1 className="title" tabIndex={-1} ref={heading}>
          {done.published ? `${done.name} is ready` : `${done.name} is saved here`}
        </h1>
        <p className="small muted">{done.date ? formatDate(done.date) : "No date"}. No players yet.</p>
      </div>
      {done.lines.length > 0 && (
        <ul className="list again-lines" role="status">
          {done.lines.map((l) => (
            <li key={l.text} className="list-row">
              <span className={`tag ${l.ok ? "ok" : "warn"}`}>{l.ok ? "Done" : "Check"}</span>
              <span className="again-line">{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      <Link className="btn primary" href={eventPath(done.kind, done.id)}>
        {done.kind === "team" ? "Open it" : "Open it and add players"}
      </Link>
      <button className="btn" type="button" onClick={copyLink}>
        Copy the new director link
      </button>
      {copiedNote && (
        <p className="small muted" role="status">
          {copiedNote}
        </p>
      )}
      <p className="small muted">Last week&apos;s director link only opens last week&apos;s event, so co-directors need this one.</p>
    </div>
  );
}
