// Reading amounts and counts that a person typed. A typo is refused with a
// message the field can show, never turned into some other number: "2O" is
// not $0 and not $2.

export type Typed = { ok: true; value: number } | { ok: false; error: string };

export type WholeRule = {
  /** Dollars: allows a leading "$", "1,500" and a trailing ".00", and words its errors in dollars. */
  money?: boolean;
  min?: number;
  max?: number;
};

/** The most a lives entry fee or cut can be, the same limit the API checks. */
export const MAX_ENTRY = 10_000;
/** The most any other dollar field can be. */
export const MAX_DOLLARS = 100_000;

const DIGITS = /^\d+$/;
const GROUPED = /^\d{1,3}(,\d{3})+$/;
const CENTS = /^(\d+|\d{1,3}(?:,\d{3})+)\.(\d{1,2})$/;

const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** A whole number from what a person typed, or a plain-language reason it is not one. */
export function parseWhole(text: string, rule: WholeRule = {}): Typed {
  const { money = false, min = 0, max = Number.MAX_SAFE_INTEGER } = rule;
  let s = text.trim();
  if (money && s.startsWith("$")) s = s.slice(1).trim();
  if (s === "") return { ok: false, error: money ? "Enter an amount in dollars" : "Enter a number" };
  if (/^-\s*\$?\d/.test(s)) return { ok: false, error: money ? "An amount can't be negative" : "Can't be negative" };
  if (money) {
    const cents = CENTS.exec(s);
    if (cents) {
      if (Number(cents[2]) !== 0) return { ok: false, error: "Whole dollars only, like 20" };
      s = cents[1].replaceAll(",", "");
    } else if (GROUPED.test(s)) {
      s = s.replaceAll(",", "");
    }
  }
  if (!DIGITS.test(s)) return { ok: false, error: money ? "Enter a whole dollar amount, like 20" : "Enter a whole number, like 2" };
  const value = Number(s);
  if (value < min) return { ok: false, error: money ? `At least $${grouped(min)}` : `At least ${min}` };
  if (value > max) return { ok: false, error: money ? `No more than $${grouped(max)}` : `No more than ${grouped(max)}` };
  return { ok: true, value };
}

/** True for a whole number of dollars, $0 or more. */
export const isWholeDollars = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
