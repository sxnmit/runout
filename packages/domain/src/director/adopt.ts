// What happens to a device's undo steps when it takes a newer copy of the event from the
// server. Moved here from apps/events/lib/adopt.ts (same rules) so the web and the phone
// share one copy. Pure, so the rules can be tested on their own.
//
// The aim is one rule a director can hold in their head: Undo takes back the last change to
// the event, whichever device made it, as far back as this device has been watching.

import type { Tournament } from "../engine.ts";
import type { Saved, Stored } from "./save-state.ts";

/** The same JSON whatever order the keys are in. The database does not keep key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** True if two copies of an event differ only in when they were last touched. */
export function sameState(a: Stored, b: Stored): boolean {
  return canonical({ ...a, updatedAt: 0 }) === canonical({ ...b, updatedAt: 0 });
}

function isLives(t: Stored): t is Tournament {
  return !t.kind && "v" in t && t.v === 3 && "seed" in t && "players" in t && Array.isArray(t.players);
}

/** A score can be undone. Money taken or corrected since then stays with the same player. */
export function withCurrentReceipts<T extends Stored>(step: T, current: T): T {
  if (step.id !== current.id || !isLives(step) || !isLives(current)) return step;
  const byId = new Map(current.players.map((p) => [p.id, p]));
  const players = step.players.map((p) => {
    const now = byId.get(p.id);
    if (!now) return p;
    const restored = { ...p, paid: now.paid };
    // Older copies omit the amount. Pin it to the fee before Undo changes that fee.
    if (now.paid && (now.paidAmount !== undefined || step.entryFee !== current.entryFee)) {
      restored.paidAmount = now.paidAmount ?? current.entryFee;
    } else {
      delete restored.paidAmount;
    }
    return restored;
  });
  return { ...step, players };
}

/**
 * This device's copy after taking `theirs`, the server's copy at `rev`.
 * Changes this device had not sent are dropped, along with their undo steps.
 */
export function adopt<T extends Stored>(mine: Saved<T>, theirs: T, rev: number): Saved<T> {
  // The last state both this device and the server agreed on.
  const agreed = mine.unsent ? mine.synced : { t: mine.t, undo: mine.undo.length };
  const fresh = { t: theirs, key: mine.key, rev, unsent: false };
  if (!agreed) return { ...fresh, undo: [] };

  const undo = mine.undo.slice(0, agreed.undo);
  // Another device's payment is no more undoable than a local payment.
  if (sameState(withCurrentReceipts(agreed.t, theirs), theirs)) return { ...fresh, undo };
  // The other device undid its change: step back with it, so Undo here does not redo it.
  const last = undo[undo.length - 1];
  if (last && sameState(withCurrentReceipts(last, theirs), theirs)) return { ...fresh, undo: undo.slice(0, -1) };
  // The other device made a change: Undo here takes it back.
  return { ...fresh, undo: [...undo, agreed.t] };
}
