"use client";

// The calls the big-screen board has seen: matches that just went onto a
// table. The rules are in packages/domain/src/board.ts; this keeps the last
// copy the screen saw and looks again when a banner or a mark runs out.

import { useEffect, useRef, useState } from "react";
import { callView, trackCalls, type CallView, type HeardCall } from "@runout/domain/board";
import type { PublicTournament } from "@runout/domain/engine";

const NOTHING: CallView = { banner: null, marked: [], nextChange: null };

/**
 * `event` is the public copy the board shows, or null for anything without
 * tables. `latestCall` changes each time a copy brings new calls, for the chime.
 */
export function useCalls(event: PublicTournament | null): CallView & { latestCall: number } {
  const seen = useRef<PublicTournament | null>(null);
  const heardRef = useRef<HeardCall[]>([]);
  const [state, setState] = useState<{ heard: HeardCall[]; now: number; latestCall: number }>({ heard: [], now: 0, latestCall: 0 });

  // A new copy: compare it with the one before.
  useEffect(() => {
    if (!event || seen.current === event) return;
    const now = Date.now();
    const { heard, fresh } = trackCalls(heardRef.current, seen.current, event, now);
    seen.current = event;
    heardRef.current = heard;
    setState((s) => ({ heard, now, latestCall: fresh.length ? now : s.latestCall }));
  }, [event]);

  const view = event ? callView(state.heard, event.status, state.now) : NOTHING;

  // Look again when the banner or a mark runs out.
  const { nextChange } = view;
  useEffect(() => {
    if (nextChange == null) return;
    const timer = setTimeout(() => setState((s) => ({ ...s, now: Date.now() })), Math.max(0, nextChange - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextChange]);

  return { ...view, latestCall: state.latestCall };
}
