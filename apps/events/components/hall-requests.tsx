"use client";

// The requests waiting at a hall (docs/decisions/0050-event-at-a-hall.md), for its owner and
// managers: each event's name and date and when it asked, never who asked, with Accept (the
// event is put at the hall, so its members see their member price) and Turn down (its director
// sees that the hall said no). Nobody is emailed or texted. On the venue's staff page (shown
// only when something waits) and on its memberships page (always). Plain staff get a 403 and
// see nothing here.

import { useCallback, useEffect, useRef, useState } from "react";
import { membershipClient, type HallRequest } from "@runout/api/membership-client";
import { answeredWords, requestLine } from "@runout/domain/director/event-hall";
import "@/app/event-hall.css";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "short", day: "numeric" });

export function HallRequests({
  venueId,
  token,
  hallName,
  quietWhenEmpty = false,
  onChanged,
}: {
  venueId: string;
  token: string;
  hallName: string;
  quietWhenEmpty?: boolean;
  onChanged?: () => void;
}) {
  const [requests, setRequests] = useState<HallRequest[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [said, setSaid] = useState<{ text: string; failed: boolean }>({ text: "", failed: false });
  const [busy, setBusy] = useState<string | null>(null);
  const sending = useRef(false);

  const load = useCallback(async () => {
    const r = await membershipClient(token).hallRequests(venueId);
    if (r.ok) setRequests(r.data.requests);
    else if (r.status === 403 || r.status === 404) setHidden(true);
    else setSaid({ text: r.message, failed: true });
  }, [token, venueId]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  if (hidden) return null;
  if (quietWhenEmpty && (requests === null || requests.length === 0) && !said.text) return null;

  const answer = async (r: HallRequest, accept: boolean) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(r.eventId);
    const sent = await membershipClient(token).answerHall(venueId, r.eventId, accept);
    sending.current = false;
    setBusy(null);
    setSaid(sent.ok ? { text: answeredWords(accept, r.name, hallName), failed: false } : { text: sent.message, failed: true });
    await load();
    if (sent.ok && accept) onChanged?.();
  };

  const head = `hall-requests-${venueId}`;
  return (
    <section className="card stack" aria-labelledby={head}>
      <h2 id={head} className="hall-requests-h2">
        Events asking to play here
      </h2>
      <p className="small muted">
        Directors ask from their event. Accept puts it at {hallName}: members see their member price on its sign-up page, and it joins the events list. Nobody is
        emailed or texted.
      </p>
      <p className={said.text ? (said.failed ? "banner" : "hall-card-said") : "visually-hidden"} role={said.failed ? "alert" : "status"} aria-live="polite">
        {said.text}
      </p>
      {requests === null && <p className="empty">Loading</p>}
      {requests !== null && requests.length === 0 && <p className="empty">No events are asking right now.</p>}
      {requests !== null && requests.length > 0 && (
        <ul className="hall-requests-list" aria-label="Events asking to play here">
          {requests.map((r) => {
            const line = requestLine(r, day);
            return (
              <li key={r.eventId} className="card hall-requests-row">
                <span>
                  <strong>{line.title}</strong>
                  <span className="small muted">{line.detail}</span>
                </span>
                <span className="btn-row">
                  <button className="btn primary small" disabled={busy !== null} onClick={() => void answer(r, true)}>
                    Accept
                  </button>
                  <button className="btn small" disabled={busy !== null} onClick={() => void answer(r, false)}>
                    Turn down
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
