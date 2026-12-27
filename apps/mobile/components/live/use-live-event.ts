// The event screen's data: the poller (components/live/poller.ts) wired to the server through
// lib/api.ts and to the public copy through lib/public-event.ts, plus this person's price.
import type { EventHall, EventRevReply, SignupSummary } from "@runout/api/contract";
import type { EventPrice } from "@runout/api/membership-client";
import { hallOfReply } from "@runout/api/event-where";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { api, route } from "@/lib/api";
import { configFromEnv, fetchPublicEvent } from "@/lib/public-event";
import { createPoller, type RevRead, type Snapshot, type SummaryRead } from "./poller";

const config = configFromEnv();

/** Whether this build can read public copies at all (EXPO_PUBLIC_SUPABASE_URL and key set). */
export const canReadEvents = config !== null;

const EMPTY: Snapshot = { event: null, load: "loading", summary: null, summaryRead: false, lastGood: null, failures: 0, checkedAt: 0 };

export function useLiveEvent(id: string): Snapshot {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);

  useEffect(() => {
    if (!config) return;
    const poller = createPoller({
      appState: AppState,
      onChange: setSnap,
      async readRev(signal): Promise<RevRead> {
        const got = await api.get<EventRevReply>(route`/events/${id}/rev`, { auth: "none", signal });
        if (got.ok) return { kind: "rev", rev: typeof got.data?.rev === "number" ? got.data.rev : null };
        return got.code === "offline" || got.code === "timeout" || got.code === "cancelled" ? { kind: "offline" } : { kind: "unknown" };
      },
      readState: (signal) => fetchPublicEvent(id, config, { signal }),
      async readSummary(signal): Promise<SummaryRead> {
        const got = await api.get<SignupSummary | null>(route`/events/${id}/signup`, { auth: "none", signal });
        return got.ok ? { kind: "summary", summary: got.data } : { kind: "failed" };
      },
    });
    poller.start();
    return () => poller.stop();
  }, [id]);

  return snap;
}

/**
 * What this person pays to enter: the member price when the event is at a hall where their
 * membership runs. Asked once per entry fee; null until it answers or when it can't.
 */
export function useEventPrice(id: string, entryFee: number | null): EventPrice | null {
  const [price, setPrice] = useState<{ key: string; value: EventPrice } | null>(null);
  const key = entryFee == null ? "" : `${id}:${entryFee}`;

  useEffect(() => {
    if (entryFee == null) return;
    const stop = new AbortController();
    void api.get<EventPrice>(route`/memberships/events/${id}/price?entry=${entryFee * 100}`, { signal: stop.signal }).then((got) => {
      if (got.ok && got.data && typeof got.data.cents === "number") setPrice({ key: `${id}:${entryFee}`, value: got.data });
    });
    return () => stop.abort();
  }, [id, entryFee]);

  return price && price.key === key ? price.value : null;
}

/**
 * Where the event is played (GET /events/:id/hall): its listed hall page's name, address and
 * id, or null when it isn't at a listed hall or the read failed. Asked once per event, with no
 * sign-in sent, so the answer can come from the edge's copy; a failure only leaves the line out.
 */
export function useEventHall(id: string): EventHall | null {
  const [hall, setHall] = useState<{ id: string; value: EventHall } | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    void api.get<unknown>(route`/events/${id}/hall`, { auth: "none", signal: stop.signal }).then((got) => {
      if (!got.ok) return;
      const read = hallOfReply({ data: got.data });
      if (read.status === "hall" && read.hall) setHall({ id, value: read.hall });
    });
    return () => stop.abort();
  }, [id]);

  return hall && hall.id === id ? hall.value : null;
}
