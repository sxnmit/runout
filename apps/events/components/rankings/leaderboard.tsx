"use client";

// The leaderboard (/rankings): overall, per game type and per venue, with
// provisional players on request. The filters live in the address, so a
// venue can share or put its own board on a TV.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { leaderboardFromServer, type RankingsResult } from "@runout/api/rankings-client";
import type { LeaderboardReply } from "@runout/api/rankings";
import { isGameType, type GameType } from "@runout/domain/rating";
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

  // What the person just picked, until the address changes. The router
  // changes the address only once the next page has loaded, so a box tied to
  // the address alone springs back unticked until then, and a second change
  // made meanwhile would build on the old address and undo the first. Any
  // change of address ends the pick: it is either the pick landing or
  // somewhere else (back, "All venues", a link), and both follow the address.
  const here = params.toString();
  const [asked, setAsked] = useState<{ game: GameType | null; provisional: boolean; from: string } | null>(null);
  if (asked && asked.from !== here) setAsked(null);
  const shown = asked && asked.from === here ? asked : { game: gameType, provisional };

  useEffect(() => {
    const ask = new AbortController();
    leaderboardFromServer({ gameType, venueId, includeProvisional: provisional, limit: 100 }, { signal: ask.signal }).then((r) => {
      if (!ask.signal.aborted) setAnswer({ key: `${gameType}|${venueId}|${provisional}`, result: r });
    });
    return () => ask.abort();
  }, [gameType, venueId, provisional]);

  const go = (next: { game?: string | null; provisional?: boolean }) => {
    const want = {
      game: next.game === undefined ? shown.game : isGameType(next.game) ? next.game : null,
      provisional: next.provisional ?? shown.provisional,
    };
    setAsked({ ...want, from: here });
    const q = new URLSearchParams(here);
    if (want.game) q.set("game", want.game);
    else q.delete("game");
    if (want.provisional) q.set("provisional", "1");
    else q.delete("provisional");
    router.replace(`/rankings${q.size ? `?${q}` : ""}`, { scroll: false });
  };

  const venueName = result?.ok ? result.data.venueName : null;
  const title = [venueName, gameType ? GAME_LABEL[gameType] : null].filter(Boolean).join(" · ") || "All players";

  return (
    <Page eyebrow="Runout rankings" title={title}>
      <div className="rk-filters">
        <label className="field">
          <span>Game</span>
          <select className="input" value={shown.game ?? ""} onChange={(e) => go({ game: e.target.value || null })}>
            <option value="">All games</option>
            {GAME_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={shown.provisional} onChange={(e) => go({ provisional: e.target.checked })} /> Show provisional players
        </label>
        {venueId && (
          <Link className="small" href={`/rankings${gameType ? `?game=${gameType}` : ""}`}>
            All venues
          </Link>
        )}
      </div>

      {result === null ? (
        <p className="empty">Loading</p>
      ) : !result.ok ? (
        <p className="banner" role="status">
          {result.code === "use-legacy" ? OFF : result.status === 404 ? "There's no such venue." : result.message}
        </p>
      ) : result.data.rows.length === 0 ? (
        <div className="card stack" style={{ padding: "20px 16px", gap: 6 }}>
          <h2 className="card-head">No ranked players yet</h2>
          <p className="muted">
            {provisional
              ? "Nobody here has chosen to be listed yet. Players show up once they have a rated match and turn on Show me on public rankings."
              : "Nobody listed has played 25 rated games yet. Tick Show provisional players to see everyone listed."}
          </p>
        </div>
      ) : (
        <ol className="card rk-board" aria-label="Leaderboard">
          {result.data.rows.map((r) => (
            <li key={r.playerId} className="rk-row">
              <span className="rk-rank" aria-label={`Rank ${r.rank}`}>
                {r.rank}
              </span>
              <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                <Link className="rk-name" href={`/rankings/players/${r.playerId}`}>
                  {r.name}
                </Link>
                <span className="rk-sub">
                  {r.games} {r.games === 1 ? "game" : "games"}
                  {r.provisional && (
                    <>
                      {" "}
                      <span className="rk-pill">Provisional</span>
                    </>
                  )}
                </span>
              </span>
              <span className="rk-rating">{r.rating}</span>
            </li>
          ))}
        </ol>
      )}
      {provisional && <p className="small muted">{PROVISIONAL_NOTE}</p>}
      <p className="small muted">{NOT_FARGO}</p>
    </Page>
  );
}
