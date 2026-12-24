// How the event screen writes times, dates and money. Pure, so tests can pin the clock style.

/**
 * Whether this phone shows a 12 hour clock. Read from the locale's hour cycle (h11/h12 for
 * 12 hour, h23/h24 for 24 hour). A phone set to 24 hours in a 12 hour locale may not tell
 * the JavaScript engine; then this follows the locale.
 */
export function uses12HourClock(): boolean {
  try {
    const cycle = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle;
    if (cycle) return cycle === "h11" || cycle === "h12";
  } catch {
    // Intl missing on an old engine: fall through to the 12 hour clock most of our players use.
  }
  return true;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "8:05 PM" or "20:05", in the phone's own time zone. Written by hand so every engine agrees. */
export function clockTime(ms: number, hour12: boolean = uses12HourClock()): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = pad(d.getMinutes());
  if (!hour12) return `${pad(h)}:${m}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A moment as "8:05 PM", with the day in front when it was not today: "Dec 9, 8:05 PM". */
export function when(ms: number, now: number, hour12: boolean = uses12HourClock()): string {
  const d = new Date(ms);
  const today = new Date(now);
  const time = clockTime(ms, hour12);
  if (d.toDateString() === today.toDateString()) return time;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${time}`;
}

/** An event's date (YYYY-MM-DD) as "Thu, Dec 18"; anything else as it was typed. */
export function eventDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  // Noon, so no time zone moves it to the day before.
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1) return iso;
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** Whole dollars as "$20" or "$1,200". */
export const dollars = (n: number): string => `$${n.toLocaleString("en-US")}`;

/** Cents as "$18" or "$18.50". */
export function cents(n: number): string {
  const whole = Math.floor(n / 100);
  const rest = n % 100;
  return rest === 0 ? `$${whole.toLocaleString("en-US")}` : `$${whole.toLocaleString("en-US")}.${pad(rest)}`;
}
