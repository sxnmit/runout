"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import { DrawHistory, DrawReveal, latestDraw, livesDrawView, useEventWithDraws, type DrawView } from "@/components/draw";
import { Logo, ThemeToggle } from "@runout/ui";
import { CancelledNotice, GoneNotice, RoundBoard, RoundHead, Sights, StandingsList, StatusDot, WinnerBanner } from "@/components/ui";
import { stageOf } from "@runout/domain/board";
import TeamPublic from "@/components/team-public";
import { MySignupsLink } from "@/components/my-signups";
import type { PublicTournament } from "@runout/domain/engine";
import { isTeam } from "@/lib/use-public-event";

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, deleted, seenDraw, setSeenDraw } = useEventWithDraws(id);

  const team = event && isTeam(event) ? event : null;
  const t = event && !isTeam(event) ? event : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
<<<<<<< HEAD
          {team && (team.cancelled ? <StatusDot status="cancelled" /> : <span className="live-dot">Sign-up open</span>)}
          {t && <StatusDot status={stageOf(t)} updatedAt={t.updatedAt} />}
=======
          {team && <span className="live-dot">Sign-up open</span>}
          {t && <StatusDot status={t.status} />}
          <MySignupsLink />
>>>>>>> f9bc9bc81a7663993a3f7cb486407a7c19c8f1bc
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {deleted ? (
          <GoneNotice />
        ) : team ? (
          <TeamPublic e={team} />
        ) : !t ? (
          <p className="empty">{checked ? "This tournament hasn't been published yet. Check back in a moment." : "Loading"}</p>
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
  // A cancelled event deals nothing new; past draws can still be replayed.
  const playing = replay ?? (latest && latestKey !== seenDraw && !t.cancelled ? latest : null);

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
        <div className="live-grid">
          <div className="stack">
            {t.cancelled && <CancelledNotice cancelled={t.cancelled} />}
            <WinnerBanner t={t} />
            {t.status === "setup" && !t.cancelled && (
              <p className="empty">Sign-up is open. Stay on this page to watch the round 1 draw when play starts.</p>
            )}
            <RoundBoard t={t} />
            <DrawHistory views={t.draws.map((d) => livesDrawView(t, d))} onReplay={setReplay} />
            <Link className="link-btn" href={`/live/${t.id}/board`}>
              Big-screen board
            </Link>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            <span className="label muted">{t.status === "setup" ? "Signed up" : "Standings"}</span>
            <StandingsList t={t} />
          </div>
        </div>
      )}
    </>
  );
}
