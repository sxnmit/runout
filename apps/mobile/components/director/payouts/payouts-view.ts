// DMS5 Payouts tab, without React: what the tab shows about the money and the steps it
// applies through useOpenDirectorEvent().apply. Pure and plain .ts so Node tests load it.
// Every amount comes from @runout/domain (payouts, directorPot, splitPrize through payouts,
// parseWhole, updateSettings, setPaid); this file only reads them and words them as the web's
// Payouts tab does (apps/events/components/director.tsx PayoutsTab). It never works out money.
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/payouts/payouts-view.ts".

import { payouts, setPaid, updateSettings, type Payouts, type Tournament } from "@runout/domain/engine";
import { MAX_ENTRY, cutProblem, parseWhole, type WholeRule } from "@runout/domain/money";
import { directorPot } from "@runout/domain/director/pot";
import { formatStartTime, readStartTime } from "@runout/domain/start-time";

/** A label and a whole-dollar amount, one line of the tab. */
export type MoneyLine = { label: string; amount: number };

export type PayoutsView = {
  /** The domain's own payouts(t), unchanged. The screen shows only what is in here. */
  payouts: Payouts;
  /** directorPot(t) from @runout/domain/director/pot: the header's "$N pot". */
  pot: number;
  /** "1st place" and "2nd place" with payouts' first and second. Null when play stopped early (split). */
  places: MoneyLine[] | null;
  /** Ended early: "Each of N gets", each, and the web's "<names> split $P." line (with the leftover sentence). */
  split: { heading: string; each: number; line: string } | null;
  /** The web's three lines: entries ("N players × $F" or "Entries (N players)"), "Your cut", "Collected so far (P of N)". */
  lines: MoneyLine[];
  /** The web's "N player(s) paid before the entry changed to $F. Collected counts what each player paid." or null. */
  otherFeeNote: string | null;
  /** "Still owing: <names>" or null. */
  owingNote: string | null;
  /** True once the event is done: entry, cut and split can't change. */
  locked: boolean;
  /** The web's locked note while locked, else null. */
  lockedNote: string | null;
  /** The web's "A new entry applies to players who pay from now on..." while not locked and someone paid, else null. */
  newEntryNote: string | null;
  /** The deposit-to-hold note: on/off, whether it can change (setup only), and the web's note. */
  deposit: { on: boolean; canToggle: boolean; note: string };
};

/** The four number fields of the tab. */
export type SettingField = "entryFee" | "houseFee" | "firstPct" | "tables";

/** Each field's label and the parseWhole rule the web uses for it. */
export const SETTING_FIELDS: Record<SettingField, { label: string; rule: WholeRule }> = {
  entryFee: { label: "Entry ($)", rule: { money: true, max: MAX_ENTRY } },
  houseFee: { label: "Your cut each ($)", rule: { money: true, max: MAX_ENTRY } },
  firstPct: { label: "1st gets (%)", rule: { min: 50, max: 100 } },
  tables: { label: "Tables", rule: { min: 1, max: 100 } },
};

/** The web's locked note (finished event). */
export const LOCKED_NOTE = "The event is finished, so the entry, your cut and the split are locked. Undo the last result to change them.";
/** The web's note under the settings once someone has paid. */
export const NEW_ENTRY_NOTE = "A new entry applies to players who pay from now on. Anyone already paid stays at what they paid.";
/** The web's deposit-to-hold note. */
export const DEPOSIT_NOTE = "Just a note for you. Runout won't ask players for a deposit or track who paid, and players don't see this.";

/** How a paid toggle is applied: not undoable, as the web (a payment is a record, not a step of play). */
export const PAID_OPTS: { undoable: boolean } = { undoable: false };

const namesOf = (players: { name: string }[]) => players.map((p) => p.name).join(", ");

/** What the Payouts tab shows for this copy. */
export function payoutsView(t: Tournament): PayoutsView {
  const p = payouts(t);
  const locked = t.status === "done";
  const split = p.split
    ? {
        heading: `Each of ${p.split.players.length} gets`,
        each: p.split.each,
        line: `${namesOf(p.split.players)} split $${p.prize}.${p.split.leftover > 0 ? ` $${p.split.leftover} doesn't split evenly. Settle it yourself.` : ""}`,
      }
    : null;
  return {
    payouts: p,
    pot: directorPot(t),
    places: split
      ? null
      : [
          { label: "1st place", amount: p.first },
          { label: "2nd place", amount: p.second },
        ],
    split,
    lines: [
      { label: p.paidOtherFee > 0 ? `Entries (${p.entrants} players)` : `${p.entrants} players × $${t.entryFee}`, amount: p.expected },
      { label: "Your cut", amount: p.house },
      { label: `Collected so far (${p.paidCount} of ${p.entrants})`, amount: p.collected },
    ],
    otherFeeNote:
      p.paidOtherFee > 0
        ? `${p.paidOtherFee} ${p.paidOtherFee === 1 ? "player" : "players"} paid before the entry changed to $${t.entryFee}. Collected counts what each player paid.`
        : null,
    owingNote: p.unpaid.length > 0 ? `Still owing: ${namesOf(p.unpaid)}` : null,
    locked,
    lockedNote: locked ? LOCKED_NOTE : null,
    newEntryNote: !locked && p.paidCount > 0 ? NEW_ENTRY_NOTE : null,
    deposit: { on: t.depositToHold === true, canToggle: t.status === "setup", note: DEPOSIT_NOTE },
  };
}

/** Whether a field can't be changed now (entry, cut and split once the event is done). */
export function fieldLocked(t: Tournament, field: SettingField): boolean {
  return field !== "tables" && t.status === "done";
}

/**
 * What leaving a field with `text` in it does. "none": empty (the saved value comes back) or the
 * same value. "error": parseWhole's own words, or cutProblem's when the cut would pass the entry;
 * nothing is applied. "save": the updateSettings step.
 */
export type SettingChange = { kind: "none" } | { kind: "error"; error: string } | { kind: "save"; value: number; step: (t: Tournament) => Tournament };

export function settingChange(t: Tournament, field: SettingField, text: string): SettingChange {
  // As the web's NumberField: an emptied field puts the saved value back, a typo shows why.
  if (text.trim() === "") return { kind: "none" };
  const typed = parseWhole(text, SETTING_FIELDS[field].rule);
  if (!typed.ok) return { kind: "error", error: typed.error };
  if (typed.value === t[field]) return { kind: "none" };
  const value = typed.value;
  // A cut above the entry would leave every prize at $0, so it isn't saved (F1).
  const clash =
    field === "houseFee" ? cutProblem("houseFee", t.entryFee, value) : field === "entryFee" ? cutProblem("entryFee", value, t.houseFee) : null;
  if (clash) return { kind: "error", error: clash };
  return { kind: "save", value, step: (x) => updateSettings(x, { [field]: value }) };
}

/** One row of who has paid, in the event's player order. Only on the director's Payouts tab. */
export type PaidRow = { id: string; name: string; paid: boolean; label: "Paid" | "Not paid" };

export function paidRows(t: Tournament): PaidRow[] {
  return t.players.map((p) => ({ id: p.id, name: p.name, paid: p.paid === true, label: p.paid === true ? "Paid" : "Not paid" }));
}

/** The engine's setPaid for one player, applied with PAID_OPTS. */
export function paidStep(id: string, paid: boolean): (t: Tournament) => Tournament {
  return (t) => setPaid(t, id, paid);
}

/** Turns the deposit-to-hold note on or off (updateSettings), as the web's button. */
export function depositStep(): (t: Tournament) => Tournament {
  return (t) => updateSettings(t, { depositToHold: t.depositToHold !== true });
}

/** The start time as the field shows it before any typing: "7:30 PM", or "" with none. */
export const startTimeShown = (t: Pick<Tournament, "startTime">) => formatStartTime(t.startTime);

/**
 * What leaving the Start time field with `text` in it does. Unlike a money field, an emptied
 * field is a change: it takes the time off ("save" with value ""). "none": the same time as
 * saved. "error": readStartTime's words; nothing is applied. It is never locked: a start time
 * is only a note on when to come, so it can change at any stage.
 */
export type StartTimeChange = { kind: "none" } | { kind: "error"; error: string } | { kind: "save"; value: string; step: (t: Tournament) => Tournament };

export function startTimeChange(t: Pick<Tournament, "startTime">, text: string): StartTimeChange {
  const typed = readStartTime(text);
  if (!typed.ok) return { kind: "error", error: typed.problem };
  if (typed.value === (t.startTime ?? "")) return { kind: "none" };
  const value = typed.value;
  return { kind: "save", value, step: (x) => updateSettings(x, { startTime: value }) };
}
