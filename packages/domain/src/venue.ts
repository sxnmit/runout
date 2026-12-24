// Venue billing rules: table time, peak hours, the business day, tax and
// checkout totals. Pure functions, no I/O, used by the browser and the server
// alike. Every amount is whole cents in and whole cents out; every time is
// milliseconds since 1970 read in the venue's time zone, never the device's.

/** 0 is Sunday, as in Date.getDay. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A weekly peak window in the venue's local time, from its start (included)
 * to its end (not included). It may wrap past Saturday into Sunday.
 */
export type PeakWindow = {
  startDay: Weekday;
  startHour: number;
  endDay: Weekday;
  endHour: number;
};

/** The venue's peak windows. Empty means no peak at any time. */
export type PeakSchedule = readonly PeakWindow[];

/** Friday 20:00 to Sunday 03:00. */
export const DEFAULT_PEAK_SCHEDULE: PeakSchedule = [
  { startDay: 5, startHour: 20, endDay: 0, endHour: 3 },
];

/** A table's price. Without a peak price it bills the normal price all week. */
export type TableRate = {
  hourlyCents: number;
  peakHourlyCents?: number | null;
};

/** The business day runs from 03:00 to 03:00 local time. */
export const BUSINESS_DAY_CUTOFF_HOUR = 3;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const requireCents = (label: string, v: number) => {
  if (!Number.isSafeInteger(v) || v < 0) {
    throw new Error(`${label} must be a whole number of cents, zero or more.`);
  }
};

const requireHour = (label: string, v: number) => {
  if (!Number.isInteger(v) || v < 0 || v > 23) {
    throw new Error(`${label} must be a whole hour from 0 to 23.`);
  }
};

const requireDay = (label: string, v: number) => {
  if (!Number.isInteger(v) || v < 0 || v > 6) {
    throw new Error(`${label} must be a whole day from 0 (Sunday) to 6 (Saturday).`);
  }
};

/** n / d rounded to the nearest integer, halves up. n >= 0, d > 0. */
const divideHalfUp = (n: bigint, d: bigint) => Number((2n * n + d) / (2n * d));

type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterFor = (tz: string) => {
  let f = formatters.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      throw new Error(`The venue's time zone "${tz}" isn't recognised.`);
    }
    formatters.set(tz, f);
  }
  return f;
};

/** The wall clock in `tz` at instant `ms`. */
const wallAt = (ms: number, tz: string): Wall => {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(tz).formatToParts(ms)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
};

const wallAsUtc = (w: Wall) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);

/** How far `tz` is ahead of UTC at instant `ms`, in milliseconds. */
const offsetAt = (ms: number, tz: string) => {
  const wholeSecond = ms - (((ms % 1000) + 1000) % 1000);
  return wallAsUtc(wallAt(ms, tz)) - wholeSecond;
};

/**
 * The instant the wall clock in `tz` reads `wall` (given as if it were UTC).
 * When the clock passes that reading twice (fall back) it is the first time;
 * when it skips it (spring forward) it is the instant the clock jumps.
 */
const instantOfWall = (wall: number, tz: string) => {
  const before = offsetAt(wall - DAY_MS, tz);
  const after = offsetAt(wall + DAY_MS, tz);
  const fits = [wall - before, wall - after].filter((t) => wallAsUtc(wallAt(t, tz)) === wall);
  if (fits.length > 0) return Math.min(...fits);
  // Skipped reading: the wall clock jumps from before the gap to after it.
  // Find the jump between the two candidates.
  let lo = wall - before - DAY_MS;
  let hi = wall - after + DAY_MS;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (wallAsUtc(wallAt(mid, tz)) < wall) lo = mid;
    else hi = mid;
  }
  return hi;
};

const minuteOfWeek = (w: Wall) => {
  const weekday = new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay();
  return weekday * 24 * 60 + w.hour * 60 + w.minute;
};

const windowStart = (win: PeakWindow) => win.startDay * 24 * 60 + win.startHour * 60;
const windowEnd = (win: PeakWindow) => win.endDay * 24 * 60 + win.endHour * 60;

/**
 * Checks every window before any is used, so a bad window later in the list
 * is refused even when an earlier one already decides the answer.
 */
const checkSchedule = (schedule: PeakSchedule) => {
  schedule.forEach((win, i) => {
    const name = schedule.length === 1 ? "The peak window" : `Peak window ${i + 1}`;
    requireDay(`${name}'s start day`, win.startDay);
    requireHour(`${name}'s start hour`, win.startHour);
    requireDay(`${name}'s end day`, win.endDay);
    requireHour(`${name}'s end hour`, win.endHour);
    if (windowStart(win) === windowEnd(win)) {
      throw new Error(`${name} must start and end at different times.`);
    }
  });
};

/** isPeak for a schedule already checked. */
const inSchedule = (ms: number, tz: string, schedule: PeakSchedule) => {
  const m = minuteOfWeek(wallAt(ms, tz));
  return schedule.some((win) => {
    const start = windowStart(win);
    const end = windowEnd(win);
    return start < end ? m >= start && m < end : m >= start || m < end;
  });
};

/** Whether the instant `ms` falls in a peak window, read on the venue's clock. */
export function isPeak(ms: number, tz: string, schedule: PeakSchedule = DEFAULT_PEAK_SCHEDULE): boolean {
  checkSchedule(schedule);
  return inSchedule(ms, tz, schedule);
}

/**
 * What a table session costs, in cents.
 *
 * The session is cut into whole-hour blocks of real time from its start; the
 * last block may be short. A block bills at the peak price when the hour
 * *begins* in a peak window, even if it runs past the window's end, and at the
 * normal price otherwise. A short block bills its share of the hour. Blocks
 * are real hours, so a session across a clock change bills the time actually
 * played (one hour less on the spring-forward night, one more on fall-back).
 *
 * Rounding: the blocks are added exactly and the sum is rounded once, to the
 * nearest cent, halves up.
 */
export function tableTimeCents(input: {
  startMs: number;
  endMs: number;
  rate: TableRate;
  tz: string;
  schedule?: PeakSchedule;
}): number {
  const { startMs, endMs, rate, tz, schedule = DEFAULT_PEAK_SCHEDULE } = input;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) {
    throw new Error("A session's start and end must be whole milliseconds.");
  }
  if (endMs < startMs) throw new Error("This session ends before it starts. Check the start and end times.");
  requireCents("The hourly price", rate.hourlyCents);
  const peak = rate.peakHourlyCents ?? null;
  if (peak !== null) requireCents("The peak hourly price", peak);
  // Checked up front so a bad schedule or time zone is refused even when no
  // block would reach it, such as a zero-length session or one with no peak price.
  checkSchedule(schedule);
  formatterFor(tz);

  let centMs = 0n;
  for (let blockStart = startMs; blockStart < endMs; blockStart += HOUR_MS) {
    const length = Math.min(HOUR_MS, endMs - blockStart);
    const price = peak !== null && inSchedule(blockStart, tz, schedule) ? peak : rate.hourlyCents;
    centMs += BigInt(price) * BigInt(length);
  }
  return divideHalfUp(centMs, BigInt(HOUR_MS));
}

/** The business day (YYYY-MM-DD) the instant `ms` belongs to at the venue. */
export function businessDayOf(ms: number, tz: string, cutoffHour = BUSINESS_DAY_CUTOFF_HOUR): string {
  requireHour("The business day's cutoff", cutoffHour);
  const w = wallAt(ms, tz);
  const date = new Date(Date.UTC(w.year, w.month - 1, w.hour < cutoffHour ? w.day - 1 : w.day));
  return date.toISOString().slice(0, 10);
}

/**
 * When the business day `day` (YYYY-MM-DD) starts and ends at the venue, as
 * instants. The end is not included and is the next day's start. A business
 * day that holds a clock change is 23 or 25 hours long.
 */
export function businessDayBounds(
  day: string,
  tz: string,
  cutoffHour = BUSINESS_DAY_CUTOFF_HOUR,
): { startMs: number; endMs: number } {
  requireHour("The business day's cutoff", cutoffHour);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const midnight = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN;
  if (!match || new Date(midnight).toISOString().slice(0, 10) !== day) {
    throw new Error(`"${day}" is not a date. Use YYYY-MM-DD.`);
  }
  const cutoff = midnight + cutoffHour * HOUR_MS;
  return { startMs: instantOfWall(cutoff, tz), endMs: instantOfWall(cutoff + DAY_MS, tz) };
}

/**
 * Tax on a subtotal, in cents. The rate is in basis points: 1300 is 13%.
 * Rounded once, to the nearest cent, halves up.
 */
export function taxCents(subtotalCents: number, taxRateBp: number): number {
  requireCents("The subtotal", subtotalCents);
  if (!Number.isSafeInteger(taxRateBp) || taxRateBp < 0) {
    throw new Error("The tax rate must be a whole number of basis points, zero or more.");
  }
  return divideHalfUp(BigInt(subtotalCents) * BigInt(taxRateBp), 10_000n);
}

export type CheckoutTotals = {
  /** Table time plus items: the amount tax is charged on. */
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
};

/**
 * A tab's totals. Tax is charged on table time plus items, never on the tip,
 * and is rounded once on the whole subtotal rather than per item.
 */
export function checkoutTotals(input: {
  tableCents: number;
  itemsCents: number;
  taxRateBp: number;
  tipCents: number;
}): CheckoutTotals {
  const { tableCents, itemsCents, taxRateBp, tipCents } = input;
  requireCents("Table time", tableCents);
  requireCents("The items", itemsCents);
  requireCents("The tip", tipCents);
  const subtotalCents = tableCents + itemsCents;
  const tax = taxCents(subtotalCents, taxRateBp);
  return { subtotalCents, taxCents: tax, tipCents, totalCents: subtotalCents + tax + tipCents };
}

/** One line of food or drink on a tab (POS3): how many, at the price copied when it was added. */
export type OrderLine = { quantity: number; unitPriceCents: number };

/**
 * What a tab's food and drink come to, in cents: each line's quantity times
 * its unit price, added exactly. Pass only the lines still on the tab (not
 * the ones taken off). No rounding here: every amount is already whole cents,
 * and tax is checkoutTotals' job, charged once on the whole subtotal. A line
 * with a quantity under 1, a price under 0, or anything not a whole number is
 * refused with a plain-language error rather than counted.
 */
export function orderSubtotalCents(lines: readonly OrderLine[]): number {
  let sum = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new Error(`A line's quantity must be a whole number of at least 1 (got ${line.quantity}).`);
    }
    if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
      throw new Error(`A line's price must be a whole number of cents, 0 or more (got ${line.unitPriceCents}).`);
    }
    sum += line.quantity * line.unitPriceCents;
  }
  if (!Number.isSafeInteger(sum)) throw new Error("The lines add up to more than can be counted exactly.");
  return sum;
}
