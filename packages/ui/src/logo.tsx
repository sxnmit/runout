import Link from "next/link";

export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="Runout home">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <circle cx="13" cy="13" r="12" fill="var(--ink)" />
        <circle cx="17" cy="9" r="4" fill="var(--accent)" />
      </svg>
      runout
    </Link>
  );
}
