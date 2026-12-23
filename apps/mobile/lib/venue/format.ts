// POS2 (tests/pos2-contract.md): how venue mode writes money, play time and clock times.
// Written by hand so every phone's JavaScript engine agrees. Pure.
// Test-first stub: the Builder fills it in.

/** Whole cents as "$1,234.05" for CAD and USD; any other currency as "1,234.05 EUR". Throws a TypeError on anything but a whole number of cents of 0 or more. */
export function formatCents(cents: number, currency: string): string {
  void cents;
  void currency;
  throw new Error("POS2: formatCents is not built yet");
}

/** Play time as h:mm, whole minutes rounded down: "0:05", "1:30", "12:00". Below zero is "0:00". */
export function elapsedText(ms: number): string {
  void ms;
  throw new Error("POS2: elapsedText is not built yet");
}

/** An instant on the venue's clock (its own time zone, not the phone's): "9:42 PM" or "21:42". */
export function venueClock(ms: number, timezone: string, hour12: boolean): string {
  void ms;
  void timezone;
  void hour12;
  throw new Error("POS2: venueClock is not built yet");
}

/** A rate as "$12.00/h", with " ($16.00/h peak)" when it has a peak price. */
export function rateText(hourlyCents: number, peakHourlyCents: number | null, currency: string): string {
  void hourlyCents;
  void peakHourlyCents;
  void currency;
  throw new Error("POS2: rateText is not built yet");
}
