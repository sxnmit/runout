"use client";

// Pieces shared by the rankings screens. Plain words, ratings as whole numbers.

import Link from "next/link";
import { Logo, ThemeToggle } from "@runout/ui";
import { GAME_TYPES, type GameType } from "@runout/domain/rating";
import "@/app/rankings.css";

export const GAME_LABEL: Record<GameType, string> = {
  "8-ball": "8-ball",
  "9-ball": "9-ball",
  "10-ball": "10-ball",
  "straight-pool": "Straight pool",
  "one-pocket": "One pocket",
  banks: "Banks",
  other: "Other",
};

export const GAME_OPTIONS = GAME_TYPES.map((g) => ({ value: g, label: GAME_LABEL[g] }));

/** What a provisional rating means, for the first place it shows. */
export const PROVISIONAL_NOTE = "Provisional: fewer than 25 rated games, so the rating can still move a lot.";

/** This is Runout's own rating, so it is never mistaken for a FargoRate number. */
export const NOT_FARGO = "Runout ratings use the Fargo scale (100 points means 2 to 1 odds per game) but are worked out only from matches played on Runout. They aren't FargoRate ratings.";

export function Page({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        <nav className="small" aria-label="Rankings">
          <Link href="/rankings">Leaderboard</Link>
        </nav>
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="title" tabIndex={-1}>
            {title}
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}

export function when(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export const pct = (rate: number | null) => (rate === null ? "-" : `${Math.round(rate * 100)}%`);
