// POS2 (tests/pos2-contract.md): how venue mode writes money, play time and clock times.
// Written by hand so every phone's JavaScript engine agrees. Pure.

const DOLLAR_CURRENCIES = new Set(["CAD", "USD"]);

const groups = (whole: number) => String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Whole cents as "$1,234.05" for CAD and USD; any other currency as "1,234.05 EUR". Throws a TypeError on anything but a whole number of cents of 0 or more. */
export function formatCents(cents: number, currency: string): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new TypeError(`Not a whole number of cents: ${cents}`);
  const number = `${groups(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
  const code = currency.toUpperCase();
  return DOLLAR_CURRENCIES.has(code) ? `$${number}` : `${number} ${code}`;
}

/** Play time as h:mm, whole minutes rounded down: "0:05", "1:30", "12:00". Below zero is "0:00". */
export function elapsedText(ms: number): string {
  const minutes = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 60_000) : 0;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
const clockFor = (timezone: string) => {
  let f = clocks.get(timezone);
  if (!f) {
    // Only the hour and minute numbers come from Intl (the zone's rules); the words are ours.
    f = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
    clocks.set(timezone, f);
  }
  return f;
};

/** An instant on the venue's clock (its own time zone, not the phone's): "9:42 PM" or "21:42". */
export function venueClock(ms: number, timezone: string, hour12: boolean): string {
  let hour = 0;
  let minute = 0;
  for (const p of clockFor(timezone).formatToParts(ms)) {
    if (p.type === "hour") hour = Number(p.value) % 24;
    if (p.type === "minute") minute = Number(p.value);
  }
  const mm = String(minute).padStart(2, "0");
  if (!hour12) return `${String(hour).padStart(2, "0")}:${mm}`;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${mm} ${hour < 12 ? "AM" : "PM"}`;
}

/** A rate as "$12.00/h", with " ($16.00/h peak)" when it has a peak price. */
export function rateText(hourlyCents: number, peakHourlyCents: number | null, currency: string): string {
  const base = `${formatCents(hourlyCents, currency)}/h`;
  return peakHourlyCents === null ? base : `${base} (${formatCents(peakHourlyCents, currency)}/h peak)`;
}
