"use client";

// Pieces shared by the rankings screens. Plain words, ratings as whole numbers.

import Link from "next/link";
import { SiteHeader } from "@/components/site-nav";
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

/**
 * A rankings screen's frame: the site header, a quiet way back to the leaderboard on the pages
 * under it (the leaderboard itself has none: review 2 found a bare purple link there), then the
 * overline and title.
 */
export function Page({ eyebrow, title, back = true, children }: { eyebrow: string; title: string; back?: boolean; children: React.ReactNode }) {
  return (
    <main className="app wide rk-app">
      <SiteHeader />
      <div className="content">
        {back && (
          <nav aria-label="Rankings">
            <Link className="inline-flex min-h-11 items-center gap-1 text-small font-semibold text-muted-foreground no-underline hover:text-foreground" href="/rankings">
              <span aria-hidden="true" className="text-primary">
                ‹
              </span>{" "}
              Leaderboard
            </Link>
          </nav>
        )}
        <div className="flex flex-col gap-1">
          <span className="text-caption font-bold uppercase tracking-[0.08em] text-muted-foreground">{eyebrow}</span>
          <h1 className="title m-0" tabIndex={-1}>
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
