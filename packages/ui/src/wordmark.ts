// The Runout wordmark's one geometry, drawn by the web apps (logo.tsx, an <svg>) and the phone
// app (components/brand/wordmark.tsx, react-native-svg), so both show the same mark.
// "runout" in a round monoline, the o drawn as a pool ball: a nine-ball yellow ball (the accent)
// with its white face. The ball alone is the app mark. Shapes only: colours come from the kit
// (letters ink, ball accent, face ball-face), so this file holds no colour.

/** The whole word, 140 x 32 units. */
export const WORDMARK = {
  width: 140,
  height: 32,
  viewBox: "0 0 140 32",
  /** The letters r, u, n, u, t as one stroked path (round caps and joins). */
  letters:
    "M2.5 29V9M2.5 18.5a9.5 9.5 0 0 1 9.5-9.5h1.5M22.5 9v11a9 9 0 0 0 18 0M40.5 9v20M49.5 29V9M49.5 18a9 9 0 0 1 18 0v11M100.5 9v11a9 9 0 0 0 18 0M118.5 9v20M127.5 3v18.5a7.5 7.5 0 0 0 7.5 7.5h1M125 9h10",
  strokeWidth: 5,
  /** The o: the ball and its white face. */
  ball: { cx: 84, cy: 19, r: 10 },
  face: { cx: 84, cy: 19, r: 4.5 },
} as const;

/** The ball alone, 24 x 24 units: app icon, favicon, small headers. */
export const MARK = {
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  ball: { cx: 12, cy: 12, r: 11 },
  face: { cx: 12, cy: 12, r: 5 },
} as const;

/** What a screen reader hears for the wordmark. */
export const WORDMARK_LABEL = "Runout";
