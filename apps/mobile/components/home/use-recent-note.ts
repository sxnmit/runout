// Notes an opened event in this phone's recent list (lib/recent-events.ts), then fills in its
// name and day from the event's public sign-up summary, or from its public copy when the
// event takes no sign-ups: the same reads the event screen makes. The list itself is never
// sent anywhere.
import type { SignupSummary } from "@runout/api/contract";
import { useEffect } from "react";
import { api, route } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { configFromEnv, fetchPublicEvent } from "@/lib/public-event";
import { createRecentEvents, noteAndDescribe } from "@/lib/recent-events";

const config = configFromEnv();

export function useNoteRecentEvent(eventId: string | null) {
  useEffect(() => {
    if (!eventId) return;
    const recent = createRecentEvents(deviceStore());
    const stop = new AbortController();
    noteAndDescribe(recent, eventId, {
      summary: () => api.get<SignupSummary | null>(route`/events/${eventId}/signup`, { auth: "none", signal: stop.signal }),
      copy: () => (config ? fetchPublicEvent(eventId, config, { signal: stop.signal }) : Promise.resolve({ status: "error" as const })),
    }).catch(() => {
      // The recent list is a convenience: a store that won't write never stops the event screen.
    });
    return () => stop.abort();
  }, [eventId]);
}
