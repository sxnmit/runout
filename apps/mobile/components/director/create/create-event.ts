// Creating a lives event on the phone (DMS2, journey D1). The form's words and limits are the
// web's: parseWhole for money and counts, MAX_ENTRY for fees, 50 to 100 for first place and
// 1 to 100 tables, as apps/events/app/page.tsx, the director's settings and the server's own
// createEvent (packages/api/src/events.ts) check them. The event is made by the engine's
// createTournament with the secure random source, and its key by @runout/domain/random newKey.
// It is kept on this phone through DMS1's store (the key goes only to the secure store) and
// sent by DMS1's sync, so the first save is the server's create and counts against its limit.
// Pure: no React Native import, so Node tests run it.

import { createTournament, updateSettings, type Rng, type Tournament } from "@runout/domain/engine";
import { MAX_ENTRY, cutProblem, parseWhole } from "@runout/domain/money";
import { readStartTime } from "@runout/domain/start-time";
import type { Saved } from "@runout/domain/director/save-state";
import { directorPath, NO_ROOM } from "../../../lib/director/events-here.ts";
import type { DirectorStore } from "../../../lib/director/store.ts";
import type { DirectorSync } from "../../../lib/director/sync.ts";

/** What the director typed, as text, plus the deposit note's switch. */
export type CreateFields = {
  name: string;
  date: string;
  /** As typed: "7:30 PM", "19:30", or "" for no set time (@runout/domain/start-time readStartTime). */
  startTime: string;
  entryFee: string;
  houseFee: string;
  firstPct: string;
  tables: string;
  depositToHold: boolean;
};

export type FieldName = Exclude<keyof CreateFields, "depositToHold">;

/** The form's fields in screen order, so the first problem can take the focus. */
export const FIELD_ORDER: FieldName[] = ["name", "date", "startTime", "entryFee", "houseFee", "firstPct", "tables"];

/** The longest name the server keeps (packages/api/src/events.ts createEvent). */
export const NAME_MAX = 60;

export const NAME_MISSING = "Enter a name for the event.";
export const NAME_TOO_LONG = "An event name is at most 60 characters.";
export const DATE_SHAPE = "Enter the date like 2026-12-23.";
export const NO_SUCH_DATE = "That date isn't on the calendar.";
export const NO_NEW_ID = "Couldn't pick a new event id. Try again.";

/**
 * A field's reason as the form shows it: a full sentence. The shared rules (parseWhole, cutProblem)
 * word theirs without a full stop, as the web shows them; the form's own words have one (QA F5).
 */
export const asSentence = (reason: string) => (/[.!?]$/.test(reason) ? reason : `${reason}.`);

/** Today on this phone's clock, as the date field writes it (YYYY-MM-DD, local time). */
export function todayDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The web's starting values: a $30 entry, $5 house cut each, 70% to first, 2 tables. */
export function createDefaults(now: Date = new Date()): CreateFields {
  return { name: "9-Ball Lives", date: todayDate(now), startTime: "", entryFee: "30", houseFee: "5", firstPct: "70", tables: "2", depositToHold: false };
}

export type EventInit = { name: string; date: string; startTime: string; entryFee: number; houseFee: number; firstPct: number; tables: number; depositToHold: boolean };

export type FormRead = { ok: true; init: EventInit } | { ok: false; errors: Partial<Record<FieldName, string>>; first: FieldName };

function readDate(text: string): { ok: true; value: string } | { ok: false; error: string } {
  const s = text.trim();
  // No date is allowed, as on the web and the server: the event shows "No date".
  if (s === "") return { ok: true, value: "" };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return { ok: false, error: DATE_SHAPE };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return { ok: false, error: NO_SUCH_DATE };
  return { ok: true, value: s };
}

/**
 * Checks every field and answers the event's settings, or every field's reason. A typo is never
 * turned into a number: "2O" tables or "12.50" dollars are refused, not rounded.
 */
export function readCreateForm(fields: CreateFields): FormRead {
  const errors: Partial<Record<FieldName, string>> = {};
  const name = fields.name.trim();
  if (name === "") errors.name = NAME_MISSING;
  else if (name.length > NAME_MAX) errors.name = NAME_TOO_LONG;
  const date = readDate(fields.date);
  if (!date.ok) errors.date = date.error;
  const startTime = readStartTime(fields.startTime);
  if (!startTime.ok) errors.startTime = startTime.problem;
  const entryFee = parseWhole(fields.entryFee, { money: true, max: MAX_ENTRY });
  if (!entryFee.ok) errors.entryFee = entryFee.error;
  const houseFee = parseWhole(fields.houseFee, { money: true, max: MAX_ENTRY });
  if (!houseFee.ok) errors.houseFee = houseFee.error;
  const firstPct = parseWhole(fields.firstPct, { min: 50, max: 100 });
  if (!firstPct.ok) errors.firstPct = firstPct.error;
  const tables = parseWhole(fields.tables, { min: 1, max: 100 });
  if (!tables.ok) errors.tables = tables.error;
  // A cut above the entry would leave every prize at $0 (QA F1), so it is refused on the cut, in
  // the Payouts tab's words (cutProblem). A free event (entry $0) takes no money, so its cut
  // isn't checked, as the Payouts tab lets an entry go to $0 whatever the cut.
  if (entryFee.ok && houseFee.ok && entryFee.value > 0) {
    const clash = cutProblem("houseFee", entryFee.value, houseFee.value);
    if (clash) errors.houseFee = clash;
  }

  const first = FIELD_ORDER.find((f) => errors[f] !== undefined);
  if (first || !date.ok || !startTime.ok || !entryFee.ok || !houseFee.ok || !firstPct.ok || !tables.ok) return { ok: false, errors, first: first ?? "name" };
  return {
    ok: true,
    init: { name, date: date.value, startTime: startTime.value, entryFee: entryFee.value, houseFee: houseFee.value, firstPct: firstPct.value, tables: tables.value, depositToHold: fields.depositToHold },
  };
}

export type CreateDeps = {
  store: DirectorStore;
  sync: DirectorSync;
  /** The secure random source (@runout/domain/random secureRandom): it picks the id and the seed of every draw. */
  rng: Rng;
  /** @runout/domain/random newKey. */
  newKey: () => string;
  /** The first save's Idempotency-Key. */
  newSaveId: () => string;
};

/** A new event's copy for this phone: never saved (rev 0) and unsent, with its first save id. */
export function newEventCopy(init: EventInit, deps: Pick<CreateDeps, "rng" | "newKey" | "newSaveId">): Saved<Tournament> {
  const made = createTournament(
    { name: init.name, date: init.date, startTime: init.startTime, entryFee: init.entryFee, houseFee: init.houseFee, firstPct: init.firstPct, tables: init.tables },
    deps.rng,
  );
  // The deposit switch is a note for the director only (F-10): the engine stores it, nothing takes money.
  const t = init.depositToHold ? updateSettings(made, { depositToHold: true }) : made;
  return { t, key: deps.newKey(), undo: [], rev: 0, unsent: true, saveId: deps.newSaveId() };
}

export type CreateResult = { ok: true; id: string; path: string } | { ok: false; errors: Partial<Record<FieldName, string>>; first: FieldName | null; message: string | null };

/** Where a new event opens: its Players tab. */
export const playersPath = (id: string) => `${directorPath(id)}/players`;

/**
 * Checks the form, keeps the new event on this phone and starts its first save without waiting
 * for it, so the event opens at once, online or not (offline it shows "Saved offline" and sends
 * itself when the connection returns, through DMS1's sync).
 */
export async function createEvent(deps: CreateDeps, fields: CreateFields): Promise<CreateResult> {
  const read = readCreateForm(fields);
  if (!read.ok) return { ok: false, errors: read.errors, first: read.first, message: null };
  let copy = newEventCopy(read.init, deps);
  // Ids are 8 letters from a secure source; one already on this phone would be overwritten, so pick again.
  for (let tries = 0; (await deps.store.load(copy.t.id)) !== null; tries++) {
    if (tries >= 3) return { ok: false, errors: {}, first: null, message: NO_NEW_ID };
    copy = newEventCopy(read.init, deps);
  }
  if (!(await deps.store.save(copy))) return { ok: false, errors: {}, first: null, message: NO_ROOM };
  // Not awaited: sync keeps one save at a time and reports its state to every open screen.
  // A throw here is a store failure; the copy stays unsent and the next open or poll sends it.
  void deps.sync.send(copy.t.id).catch(() => undefined);
  return { ok: true, id: copy.t.id, path: playersPath(copy.t.id) };
}
