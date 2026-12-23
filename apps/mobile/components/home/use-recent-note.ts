// Notes an opened event in this phone's recent list (lib/recent-events.ts), then fills in its
// name and day from the event's public sign-up summary, the same read the event screen makes.
// The list itself is never sent anywhere.
import type { SignupSummary } from "@runout/api/contract";
import { useEffect } from "react";
import { api, route } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { createRecentEvents } from "@/lib/recent-events";

export function useNoteRecentEvent(eventId: string | null) {
  useEffect(() => {
    if (!eventId) return;
    const recent = createRecentEvents(deviceStore());
    const stop = new AbortController();
    void (async () => {
      try {
        if (!(await recent.note({ eventId }))) return;
        const reply = await api.get<SignupSummary | null>(route`/events/${eventId}/signup`, { auth: "none", signal: stop.signal });
        if (reply.ok && reply.data) await recent.describe(eventId, { name: reply.data.name, date: reply.data.date });
      } catch {
        // The recent list is a convenience: a store that won't write never stops the event screen.
      }
    })();
    return () => stop.abort();
  }, [eventId]);
}
