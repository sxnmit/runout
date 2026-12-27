// Where a lives tournament is played, as one card on its public pages: the hall's
// name (a link to its hall page) and street address. Nothing when there's no
// listed hall to show. Shared words: @runout/api/event-where.

import Link from "next/link";
import type { EventHall } from "@runout/api/contract";
import { hallAddress, hallPath } from "@runout/api/event-where";

export function EventWhere({ hall, compact = false }: { hall: EventHall | null; compact?: boolean }) {
  if (!hall) return null;
  const address = hallAddress(hall);
  if (compact) {
    return (
      <span className="event-where-line">
        {hall.name}
        {address ? ` · ${address}` : ""}
      </span>
    );
  }
  return (
    <Link className="card event-where" href={hallPath(hall)} aria-label={`Played at ${hall.name}${address ? `, ${address}` : ""}. Opens the hall page.`}>
      <span className="stack" style={{ gap: 2 }}>
        <span className="eyebrow">Where</span>
        <strong>{hall.name}</strong>
        {address && <span className="small muted">{address}</span>}
      </span>
      <span aria-hidden="true" className="event-where-go">
        ›
      </span>
    </Link>
  );
}
