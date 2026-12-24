"use client";

// The leaderboard (/rankings): overall, per game type and per venue, with
// provisional players on request. The filters live in the address, so a
// venue can share or put its own board on a TV.
// v1 look (review 2): the phone's layout on shadcn/ui: overline and title, a
// segmented game filter, then one card with column heads and hairline rows,
// ranks 1 yellow, 2 ink, 3 muted, names in ink with no underline.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { leaderboardFromServer, type RankingsResult } from "@runout/api/rankings-client";
import type { LeaderboardReply } from "@runout/api/rankings";
import { isGameType } from "@runout/domain/rating";
import { Badge } from "@/components/shadcn/badge";
import { Card, CardTitle } from "@/components/shadcn/card";
import { TableOutline } from "@/components/table-outline";
import { GAME_LABEL, GAME_OPTIONS, NOT_FARGO, Page, PROVISIONAL_NOTE } from "./common";

const OFF = "Rankings aren't switched on here yet.";

export default function Leaderboard() {
  const params = useSearchParams();
  const router = useRouter();
  const rawGame = params.get("game");
  const gameType = isGameType(rawGame) ? rawGame : null;
  const venueId = params.get("venue");
  const provisional = params.get("provisional") === "1";
  // The answer is kept with the filters it was for, so a change of filter shows Loading, not the old board.
  const key = `${gameType}|${venueId}|${provisional}`;
  const [answer, setAnswer] = useState<{ key: string; result: RankingsResult<LeaderboardReply> } | null>(null);
  const result = answer?.key === key ? answer.result : null;

  useEffect(() => {
    const ask = new AbortController();
    leaderboardFromServer({ gameType, venueId, includeProvisional: provisional, limit: 100 }, { signal: ask.signal }).then((r) => {
      if (!ask.signal.aborted) setAnswer({ key: `${gameType}|${venueId}|${provisional}`, result: r });
    });
    return () => ask.abort();
  }, [gameType, venueId, provisional]);

  const go = (next: { game?: string | null; provisional?: boolean }) => {
    const q = new URLSearchParams(params.toString());
    if (next.game !== undefined) {
      if (next.game) q.set("game", next.game);
      else q.delete("game");
    }
    if (next.provisional !== undefined) {
      if (next.provisional) q.set("provisional", "1");
      else q.delete("provisional");
    }
    router.replace(`/rankings${q.size ? `?${q}` : ""}`, { scroll: false });
  };

  const venueName = result?.ok ? result.data.venueName : null;
  const title = [venueName, gameType ? GAME_LABEL[gameType] : null].filter(Boolean).join(" · ") || "All players";

  const games = [{ value: null as string | null, label: "All games" }, ...GAME_OPTIONS];

  return (
    <Page eyebrow="Runout rankings" title={title} back={false}>
      <div className="flex flex-col gap-3">
        {/* The game filter as a segmented control, as on the phone (review 2: no native select).
            It scrolls sideways on a narrow screen, with a fade at the right edge. */}
        <div className="relative overflow-hidden rounded-full bg-raised">
          <div role="radiogroup" aria-label="Game" className="flex gap-1 overflow-x-auto p-1 pr-10 [scrollbar-width:none]">
            {games.map((g) => {
              const on = (g.value ?? null) === gameType;
              return (
                <button
                  key={g.label}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => go({ game: g.value })}
                  className={`min-h-11 shrink-0 cursor-pointer whitespace-nowrap rounded-full border-0 px-4 font-sans text-small transition-colors duration-150 ${
                    on ? "bg-card font-bold text-foreground" : "bg-transparent font-semibold text-muted-foreground hover:bg-card"
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-raised to-transparent" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-solid border-border px-4 text-small font-semibold text-muted-foreground has-[:checked]:border-foreground has-[:checked]:bg-raised has-[:checked]:text-foreground">
            <input type="checkbox" className="m-0 h-4 w-4 accent-primary" checked={provisional} onChange={(e) => go({ provisional: e.target.checked })} />
            Show provisional players
          </label>
          {venueId && (
            <Link className="text-small font-semibold text-muted-foreground no-underline hover:text-foreground" href={`/rankings${gameType ? `?game=${gameType}` : ""}`}>
              All venues
            </Link>
          )}
        </div>
      </div>

      {result === null ? (
        <Card className="gap-0 overflow-hidden py-0" aria-busy="true" aria-label="Loading the leaderboard">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className={`flex min-h-14 items-center gap-4 px-4 py-3 ${i < 4 ? "border-0 border-b border-solid border-border" : ""}`} aria-hidden="true">
              <span className="block h-5 w-6 rounded-control bg-raised" />
              <span className="flex flex-1 flex-col gap-2">
                <span className="block h-4 w-2/5 rounded-control bg-raised" />
                <span className="block h-3 w-1/5 rounded-control bg-raised" />
              </span>
              <span className="block h-5 w-12 rounded-control bg-raised" />
            </div>
          ))}
        </Card>
      ) : !result.ok ? (
        <p className="banner" role="status">
          {result.code === "use-legacy" ? OFF : result.status === 404 ? "There's no such venue." : result.message}
        </p>
      ) : result.data.rows.length === 0 ? (
        <Card className="items-center px-4 py-6 text-center">
          <TableOutline className="h-12 w-auto text-border" />
          <CardTitle>No ranked players yet</CardTitle>
          <p className="m-0 max-w-prose text-small text-muted-foreground">
            {provisional
              ? "Nobody here has chosen to be listed yet. Players show up once they have a rated match and turn on Show me on public rankings."
              : "Nobody listed has played 25 rated games yet. Tick Show provisional players to see everyone listed."}
          </p>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          {/* Column heads, read by sight only: each row speaks for itself. */}
          <div aria-hidden="true" className={`${ROW_GRID} border-0 border-b border-solid border-border pb-2 pt-3`}>
            <span className={`${HEAD} text-right`}>#</span>
            <span className={HEAD}>Player</span>
            <span className={`${HEAD} hidden text-right sm:block`}>Games</span>
            <span className={`${HEAD} text-right`}>Rating</span>
          </div>
          <ol className="m-0 list-none p-0" aria-label="Leaderboard">
            {result.data.rows.map((r, i) => (
              <li key={r.playerId} className={i < result.data.rows.length - 1 ? "border-0 border-b border-solid border-border" : ""}>
                <Link
                  className={`${ROW_GRID} min-h-14 py-2.5 text-foreground no-underline transition-colors duration-150 hover:bg-raised`}
                  href={`/rankings/players/${r.playerId}`}
                  aria-label={`Rank ${r.rank}, ${r.name}, rating ${r.rating}, ${r.games} ${r.games === 1 ? "game" : "games"}${r.provisional ? ", provisional" : ""}`}
                >
                  {/* Ranks in the body face (Inter): Space Grotesk's 1 has a flag and a foot and its 3 a flat top, odd alone at this size (reviews 2 and 3). */}
                  <span className={`text-right font-bold ${RANK_TONE[r.rank - 1] ?? "text-body font-normal text-muted-foreground"}`}>
                    {r.rank}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-body font-semibold text-foreground">{r.name}</span>
                    <span className="flex items-center gap-2 text-small tabular-nums text-muted-foreground sm:hidden">
                      {r.games} {r.games === 1 ? "game" : "games"}
                      {r.provisional && <Badge variant="outline">Provisional</Badge>}
                    </span>
                    {r.provisional && (
                      <span className="hidden sm:inline-flex">
                        <Badge variant="outline">Provisional</Badge>
                      </span>
                    )}
                  </span>
                  <span className="hidden text-right text-small font-semibold tabular-nums text-muted-foreground sm:block">{r.games}</span>
                  <span className="text-right font-display text-subhead font-bold tabular-nums">{r.rating}</span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {provisional && <p className="m-0 text-small text-muted-foreground">{PROVISIONAL_NOTE}</p>}
      <p className="m-0 text-small text-muted-foreground">{NOT_FARGO}</p>
    </Page>
  );
}

/** Rank 1 yellow, 2 ink, 3 muted, at subhead size; the rest body size, muted (as the phone). */
const RANK_TONE = ["text-subhead text-primary", "text-subhead text-foreground", "text-subhead text-muted-foreground"];
/** # 40, player, games 64 (from a small laptop up; under the name on a phone), rating 72. */
const ROW_GRID = "grid grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 px-4 sm:grid-cols-[2.5rem_minmax(0,1fr)_4rem_4.5rem]";
const HEAD = "text-caption font-bold uppercase tracking-[0.08em] text-muted-foreground";
