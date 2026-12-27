"use client";

// A hall's one upcoming list on the web (decision record 0034's area, the audit's "two event
// lists" gap): the public list on the hall page (/venues/<id>) and its staff's editor
// (/venues/manage/<id>). One list for everyone: Runout events at the hall show by themselves
// (marked "Runout event", with a Sign up link), and what the hall's staff post by hand stays
// beside them for what Runout doesn't run. The words are @runout/api/hall-events-view's, the
// same as the phone's. Kept apart from venues.tsx so a test can press it with few stand-ins.

import Link from "next/link";
import { useState } from "react";
import type { PublicStatus } from "@runout/domain/my-signups";
import type { VenueClient } from "@runout/api/venue-finder-client";
import type { VenueDetailReply, VenueEvent, VenueProfile } from "@runout/api/venue-finder-contract";
import { CODE_LABEL, hallEventWhen, kindText, ownerRowText, POST_HINT, REMOVE_POST, undatedText } from "@runout/api/hall-events-view";
import { instantIn } from "@/lib/venue-form";
import { venueEventLink } from "@/lib/venue-event-link";

/** The hall page's list: each row's kind, when (the hall's clock, or only the day), note, and for a Runout event where to sign up. */
export function HallEventsList({ events, timezone, statuses }: { events: readonly VenueEvent[]; timezone: string; statuses: Record<string, PublicStatus> }) {
  if (events.length === 0) return <p className="small muted">Nothing coming up here yet.</p>;
  return (
    <ul className="venue-rows">
      {events.map((e) => {
        const link = e.eventId ? venueEventLink(e.eventId, statuses[e.eventId] ?? null) : null;
        return (
          <li key={e.id} className="venue-event">
            <span className="venue-row">
              <strong>{link ? <Link href={link.href}>{e.title}</Link> : e.title}</strong>
              <span className="venue-tags">
                {link?.tag && <span className={link.tag === "Live now" ? "tag ok" : "tag"}>{link.tag}</span>}
                <span className={e.kind === "runout" ? "tag win" : "tag"}>{kindText(e)}</span>
              </span>
            </span>
            <span className="small muted">{hallEventWhen(e, timezone)}</span>
            {e.note && <span className="small">{e.note}</span>}
            {e.kind === "runout" && link && !link.tag && (
              <Link className="small" href={link.href} aria-label={`Sign up for ${e.title}`}>
                Sign up
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function EventsEditor({
  venue,
  events,
  undated,
  api,
  onChange,
}: {
  venue: VenueProfile;
  events: VenueDetailReply["events"];
  undated: number;
  api: Pick<VenueClient, "addEvent" | "removeEvent">;
  onChange: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = undatedText(undated);

  /** Removes the hall's own posts in a row, one by one; stops at the first refusal. */
  const remove = async (ids: string[]) => {
    setBusy(true);
    for (const id of ids) {
      const r = await api.removeEvent(venue.id, id);
      if (!r.ok) {
        setBusy(false);
        return setProblem({ field: null, message: r.message });
      }
    }
    setBusy(false);
    await onChange();
  };

  return (
    <section className="card stack" aria-labelledby="f-events">
      <h2 className="venues-h2" id="f-events">
        Upcoming events
      </h2>
      <p className="small muted">{POST_HINT}</p>
      {events.length === 0 ? (
        <p className="small muted">Nothing coming up here yet.</p>
      ) : (
        <ul className="venue-rows">
          {events.map((e) => (
            <li key={e.id} className="venue-row">
              <span className="stack" style={{ gap: 2 }}>
                <span className="venue-tags">
                  <strong>{e.title}</strong>
                  <span className={e.kind === "runout" ? "tag win" : "tag"}>{kindText(e)}</span>
                </span>
                <span className="small muted">{hallEventWhen(e, venue.timezone)}</span>
                <span className="small muted">{ownerRowText(e)}</span>
              </span>
              {e.postedIds.length > 0 && (
                <button
                  className="btn small"
                  type="button"
                  disabled={busy}
                  aria-label={e.kind === "runout" ? `${REMOVE_POST} of ${e.title}` : `Remove ${e.title}`}
                  onClick={() => void remove(e.postedIds)}
                >
                  {e.kind === "runout" ? REMOVE_POST : "Remove"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {waiting && (
        <p className="small" role="status">
          {waiting}
        </p>
      )}
      <form
        className="stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await api.addEvent(venue.id, {
            title,
            startsAt: instantIn(starts, venue.timezone) ?? starts,
            endsAt: ends ? (instantIn(ends, venue.timezone) ?? ends) : null,
            eventId: code || null,
            note,
          });
          setBusy(false);
          if (!r.ok) return setProblem({ field: r.field, message: r.message });
          setProblem(null);
          setTitle("");
          setStarts("");
          setEnds("");
          setCode("");
          setNote("");
          await onChange();
        }}
      >
        <h3 className="small">Post an event</h3>
        <label className="field">
          <span>Event name</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="venue-two">
          <label className="field">
            <span>Starts (venue time)</span>
            <input className="input" type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
          </label>
          <label className="field">
            <span>Ends (optional)</span>
            <input className="input" type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>{CODE_LABEL}</span>
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="field">
          <span>Note (optional)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {problem && (
          <p className="field-error" role="alert">
            {problem.message}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Posting" : "Post event"}
        </button>
      </form>
    </section>
  );
}
