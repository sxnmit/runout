// DMS5 Payouts tab, without React: what the tab shows about the money and the steps it
// applies through useOpenDirectorEvent().apply. Pure and plain .ts so Node tests load it.
// Every amount comes from @runout/domain (payouts, directorPot, splitPrize through payouts,
// parseWhole, updateSettings, setPaid); this file only reads them and words them as the web's
// Payouts tab does (apps/events/components/director.tsx PayoutsTab). It never works out money.
// Contract: apps/mobile/tests/dms5-contract.md, "components/director/payouts/payouts-view.ts".
// DMS5 test-first stub: the Builder fills these in.

import type { Payouts, Tournament } from "@runout/domain/engine";
import type { WholeRule } from "@runout/domain/money";

const notBuilt = (name: string): never => {
  throw new Error(`DMS5: ${name} is not built yet`);
};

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
export const SETTING_FIELDS = {} as Record<SettingField, { label: string; rule: WholeRule }>;

/** The web's locked note (finished event). */
export const LOCKED_NOTE = "";
/** The web's note under the settings once someone has paid. */
export const NEW_ENTRY_NOTE = "";
/** The web's deposit-to-hold note. */
export const DEPOSIT_NOTE = "";

/** How a paid toggle is applied: not undoable, as the web (a payment is a record, not a step of play). */
export const PAID_OPTS = {} as { undoable: boolean };

/** What the Payouts tab shows for this copy. */
export function payoutsView(t: Tournament): PayoutsView {
  void t;
  return notBuilt("payoutsView");
}

/** Whether a field can't be changed now (entry, cut and split once the event is done). */
export function fieldLocked(t: Tournament, field: SettingField): boolean {
  void t;
  void field;
  return notBuilt("fieldLocked");
}

/**
 * What leaving a field with `text` in it does. "none": empty (the saved value comes back) or the
 * same value. "error": parseWhole's own words, nothing is applied. "save": the updateSettings step.
 */
export type SettingChange = { kind: "none" } | { kind: "error"; error: string } | { kind: "save"; value: number; step: (t: Tournament) => Tournament };

export function settingChange(t: Tournament, field: SettingField, text: string): SettingChange {
  void t;
  void field;
  void text;
  return notBuilt("settingChange");
}

/** One row of who has paid, in the event's player order. Only on the director's Payouts tab. */
export type PaidRow = { id: string; name: string; paid: boolean; label: "Paid" | "Not paid" };

export function paidRows(t: Tournament): PaidRow[] {
  void t;
  return notBuilt("paidRows");
}

/** The engine's setPaid for one player, applied with PAID_OPTS. */
export function paidStep(id: string, paid: boolean): (t: Tournament) => Tournament {
  void id;
  void paid;
  return notBuilt("paidStep");
}

/** Turns the deposit-to-hold note on or off (updateSettings), as the web's button. */
export function depositStep(): (t: Tournament) => Tournament {
  return notBuilt("depositStep");
}
