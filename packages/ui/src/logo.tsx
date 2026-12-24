import Link from "next/link";
import { MARK, WORDMARK } from "./wordmark";

/** The wordmark as an inline SVG. Letters take the text colour (currentColor), the ball the accent. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={WORDMARK.viewBox} width={WORDMARK.width} height={WORDMARK.height} aria-hidden="true" focusable="false">
      <path d={WORDMARK.letters} fill="none" stroke="currentColor" strokeWidth={WORDMARK.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <circle {...WORDMARK.ball} fill="var(--accent)" />
      <circle {...WORDMARK.face} fill="var(--ball-face)" />
    </svg>
  );
}

/** The ball alone. */
export function Mark({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <svg className={className} viewBox={MARK.viewBox} width={size} height={size} aria-hidden="true" focusable="false">
      <circle {...MARK.ball} fill="var(--accent)" />
      <circle {...MARK.face} fill="var(--ball-face)" />
    </svg>
  );
}

/** The wordmark as the link home, at the left of every header. */
export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="Runout home">
      <Wordmark />
    </Link>
  );
}
