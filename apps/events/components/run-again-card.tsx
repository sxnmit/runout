"use client";

// The card on a finished or past event's screen that opens "Run this again" (components/run-again.tsx).

import Link from "next/link";
import { canRunAgain, type AgainEvent } from "@runout/domain/director/run-again";
import { useHydrated } from "@/lib/hydrated";
import { againPath, todayHere } from "@/lib/run-again";
import "@/app/run-again.css";

export function RunAgainCard({ event }: { event: AgainEvent }) {
  const hydrated = useHydrated();
  // The day is this device's own, so the card waits for the browser.
  if (!hydrated || !canRunAgain(event, todayHere())) return null;
  const head = `again-card-${event.id}`;
  return (
    <section className="card again-card" aria-labelledby={head}>
      <strong id={head}>Same time next week?</strong>
      <p className="small muted">Make a new event with these settings on a day you pick. You check it before it goes up. Players, results and money stay with this one.</p>
      <Link className="btn" href={againPath(event.id)}>
        Run this again
      </Link>
    </section>
  );
}
