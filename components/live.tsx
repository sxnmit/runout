"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import { DrawHistory, DrawReveal, livesDrawView, type DrawView } from "@/components/draw";
import { Logo, RoundBoard, RoundHead, Sights, StandingsList, StatusDot, ThemeToggle, WinnerBanner } from "@/components/ui";
import TeamPublic from "@/components/team-public";
import type { PublicTournament } from "@/lib/engine";
import { isTeam, usePublicEvent, type PublicEvent } from "@/lib/use-public-event";

/** A draw this recent is played as it arrives. An older one waits in the history. */
const FRESH_DRAW_MS = 2 * 60 * 1000;

const latestDraw = (t: PublicTournament): DrawView | null => {
  const latest = t.draws.at(-1);
  return latest ? livesDrawView(t, latest) : null;
};

export default function Live() {
  const { id } = useParams<{ id: string }>();
  // The last draw this viewer has watched or skipped.
  const [seenDraw, setSeenDraw] = useState("");
  // Arriving mid-tournament: only play the latest draw if it has just happened.
  const skipOldDraw = useCallback((first: PublicEvent) => {
    if (isTeam(first)) return;
    const latest = latestDraw(first);
    const fresh = latest && first.status === "running" && Date.now() - latest.at < FRESH_DRAW_MS;
    if (latest && !fresh) setSeenDraw(latest.key);
  }, []);
  const { event, checked } = usePublicEvent(id, skipOldDraw);

  const team = event && isTeam(event) ? event : null;
  const t = event && !isTeam(event) ? event : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team && <span className="live-dot">Sign-up open</span>}
          {t && <StatusDot status={t.status} />}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {team ? (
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
        <div className="live-grid">
          <div className="stack">
            <WinnerBanner t={t} />
            {t.status === "setup" && (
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
