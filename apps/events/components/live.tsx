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
import { useTeamSignupInfo } from "@/lib/use-team-signup";
import { FollowPlayer } from "@/components/follow";
import { EventWhere } from "@/components/event-where";
import { useEventHall } from "@/lib/use-event-hall";
import { useMyRecord } from "@/lib/use-my-record";
import { ListingAsk } from "@/components/listing-ask";

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, deleted, seenDraw, setSeenDraw } = useEventWithDraws(id);

  const team = event && isTeam(event) ? event : null;
  const t = event && !isTeam(event) ? event : null;
  const signup = useTeamSignupInfo(team ? id : null);
  const signupOpen = signup.info?.open === true;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team &&
            (team.cancelled ? (
              <StatusDot status="cancelled" />
            ) : (
              signup.info !== undefined && <span className={`live-dot${signupOpen ? "" : " off"}`}>{signupOpen ? "Sign-up open" : "Sign-up closed"}</span>
            ))}
          {t && <StatusDot status={stageOf(t)} updatedAt={t.updatedAt} />}
          <MySignupsLink />
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {deleted ? (
          <GoneNotice />
        ) : team ? (
          <TeamPublic e={team} signup={signup} />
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
  const hall = useEventHall(t.id);
  // A finished event's results: ask a signed-in player with a record about public rankings, if not asked yet.
  const finished = t.status === "done" && !t.cancelled;
  const me = useMyRecord(finished);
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
      {!playing && <EventWhere hall={hall} />}
      <FollowPlayer t={t} hidden={Boolean(playing)} />
      <Sights />
      {playing ? (
        <DrawReveal key={playing.key} view={playing} onDone={finish} />
      ) : (
        <div className="live-grid">
          <div className="stack">
            {t.cancelled && <CancelledNotice cancelled={t.cancelled} />}
            <WinnerBanner t={t} />
            {finished && <ListingAsk who={me} moment="results" />}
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
