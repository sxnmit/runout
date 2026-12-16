"use client";

import { useMemo } from "react";
import type { Tournament } from "@runout/domain/engine";
import { addRegulars, hasName, regularsToAdd, type Regular } from "@runout/domain/repeat";
import { lastTimeFor } from "@/lib/repeat";
import type { Apply } from "@/lib/use-event";

/**
 * On an event made with Run again, before the start: last time's players, to
 * add in one tap each or all at once. Read from the old event on this device
 * only, so it works offline and shows nothing when that event isn't here.
 */
export function LastTime({ t, apply }: { t: Tournament; apply: Apply<Tournament> }) {
  const list = useMemo(() => lastTimeFor(t.id), [t.id]);
  if (t.status !== "setup" || !list || list.length === 0) return null;
  const left = regularsToAdd(t, list);

  // Worked out again from the latest copy, so a double tap adds nobody twice.
  const add = (picks: Regular[]) =>
    apply((x) => {
      const fresh = regularsToAdd(x, picks);
      if (fresh.length === 0) throw new Error(picks.length === 1 ? `${picks[0].name} is already in the player list` : "Everyone from last time is already in the player list");
      return addRegulars(x, fresh);
    });

  return (
    <section className="card" aria-labelledby="last-time">
      <span id="last-time" className="label">
        Last time
      </span>
      <p className="small muted">
        {left.length === 0 ? "Everyone from last time is in the player list." : "Tap Add for each player who's here. They start as not paid."}
      </p>
      {left.length > 1 && (
        <button className="btn primary" onClick={() => add(left)}>
          Add all {left.length}
        </button>
      )}
      <div className="list">
        {list.map((r) => {
          const added = hasName(t, r.name);
          return (
            <div key={r.name} className="list-row">
              <span>
                <strong>{r.name}</strong>
                <span className="small muted"> · {r.rating != null ? r.rating : "No rating"}</span>
              </span>
              {added ? (
                <span className="small muted">Added</span>
              ) : (
                <button className="btn small" onClick={() => add([r])} aria-label={`Add ${r.name}`}>
                  Add
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
