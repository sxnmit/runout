"use client";

// Where a lives tournament is played, for its public pages (sign-up link, live
// page, big-screen board): GET /api/v1/events/:id/hall, asked once per event
// with no sign-in, so the edge can answer it. A failure, no hall or a hidden
// hall page all answer null, and the page shows no Where line.

import { useEffect, useState } from "react";
import type { EventHall } from "@runout/api/contract";
import { eventHallFromServer } from "@runout/api/event-where";

export function useEventHall(eventId: string | null, read: typeof eventHallFromServer = eventHallFromServer): EventHall | null {
  const [hall, setHall] = useState<{ id: string; value: EventHall } | null>(null);
  useEffect(() => {
    if (!eventId) return;
    let live = true;
    void read(eventId).then((got) => {
      if (live && got.status === "hall" && got.hall) setHall({ id: eventId, value: got.hall });
    });
    return () => {
      live = false;
    };
  }, [eventId, read]);
  // Filed under the event it was read for, so another event's page never shows this one's hall.
  return hall && hall.id === eventId ? hall.value : null;
}
