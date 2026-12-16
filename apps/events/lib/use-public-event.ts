"use client";

// The public copy of one event, kept up to date. Shared by every screen that
// anyone with the link can open, so they all follow the event the same way.

import { useEffect, useRef, useState } from "react";
import { publicCopy, type PublicTournament, type Tournament } from "@runout/domain/engine";
import { watch, type Stored } from "./store";
import { toPublic, type PublicTeamEvent, type TeamEvent } from "@runout/domain/teams";

export type PublicEvent = PublicTournament | PublicTeamEvent;

export const isTeam = (x: Stored): x is PublicTeamEvent | TeamEvent => x.kind === "team";

// On the director's own device the local copy is the full event, so strip it
// the same way the published copy is stripped. Copies published by older
// versions are brought up to date first.
function publicView(x: Stored): PublicEvent {
  if (isTeam(x)) return "public" in x ? x : toPublic(x);
  return publicCopy(x as Tournament | PublicTournament);
}

/**
 * `checked` turns true once the device and the database have both been asked,
 * so "not published yet" can be told apart from "still loading".
 * `heardAt` is when an up-to-date copy last arrived (changed or not), or null before the first.
 * `onFirst` is called once, with the first copy to arrive, before it is shown.
 */
export function usePublicEvent(id: string, onFirst?: (event: PublicEvent) => void) {
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [checked, setChecked] = useState(false);
  // When an up-to-date copy last arrived, so a screen can say when updates stopped (D18).
  const [heardAt, setHeardAt] = useState<number | null>(null);
  const first = useRef(true);

  useEffect(
    () =>
      watch<PublicEvent>(
        id,
        (next) => {
          setChecked(true);
          if (!next) return;
          const view = publicView(next);
          if (first.current) {
            first.current = false;
            onFirst?.(view);
          }
          setEvent(view);
        },
        publicView,
        () => setHeardAt(Date.now()),
      ),
    [id, onFirst],
  );

  return { event, checked, heardAt };
}
