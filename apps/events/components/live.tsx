"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import { DrawHistory, DrawReveal, latestDraw, livesDrawView, useEventWithDraws, type DrawView } from "@/components/draw";
import { Logo, ThemeToggle } from "@runout/ui";
import { PlayedThisRound, RoundBoard, RoundHead, Sights, Standings, WinnerBanner } from "@/components/ui";
import { ConnectionStatus } from "@/components/connection";
import { LoadingShape } from "@/components/kit";
import TeamPublic from "@/components/team-public";
import type { PublicTournament } from "@runout/domain/engine";
import { isTeam } from "@/lib/use-public-event";

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, heardAt, seenDraw, setSeenDraw } = useEventWithDraws(id);

  const team = event && isTeam(event) ? event : null;
  const t = event && !isTeam(event) ? event : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team && <span className="live-dot">Sign-up open</span>}
          {t && <ConnectionStatus status={t.status} heardAt={heardAt} />}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {team ? (
          <TeamPublic e={team} />
        ) : !t ? (
          checked ? (
            <p className="empty">This tournament hasn&apos;t been published yet. Check back in a moment.</p>
          ) : (
            // The page's shape while the event loads, never a bare word (D24).
            <LoadingShape what="Loading the event" />
          )
        ) : (
          <LiveTournament t={t} seenDraw={seenDraw} onSeen={setSeenDraw} />
        )}
      </div>
    </main>
  );
}

function LiveTournament({ t, seenDraw, onSeen }: { t: PublicTournament; seenDraw: string; onSeen: (key: string) => void }) {
  const [replay, setReplay] = useState<DrawView | null>(null);
  const latest = latestDraw(t);
  const latestKey = latest?.key ?? "";
  const playing = replay ?? (latest && latestKey !== seenDraw ? latest : null);

  const finish = useCallback(() => {
    if (replay) setReplay(null);
    else onSeen(latestKey);
  }, [replay, latestKey, onSeen]);

  return (
    <>
      <RoundHead t={t} />
      <Sights />
      {playing ? (
        <DrawReveal key={playing.key} view={playing} onDone={finish} />
      ) : (
        // Phones read top to bottom: the tables (or the winner), then the standings, then
        // this round's results and the draw history, with the board link last (D7). On a
        // wide screen the standings move to their own column beside the rest.
        <div className="live-layout">
          <div className="live-main">
            <WinnerBanner t={t} />
            {t.status === "setup" && (
              <p className="empty">Sign-up is open. Stay on this page to watch the round 1 draw when play starts.</p>
            )}
            <RoundBoard t={t} />
          </div>
          <div className="live-side">
            <Standings t={t} />
          </div>
          <div className="live-rest">
            <PlayedThisRound t={t} />
            <DrawHistory views={t.draws.map((d) => livesDrawView(t, d))} onReplay={setReplay} />
            <Link className="link-btn" href={`/live/${t.id}/board`}>
              Big-screen board
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
