"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DrawHistory,
  DrawReveal,
  Logo,
  RoundBoard,
  RoundHead,
  Sights,
  StandingsList,
  ThemeToggle,
  WinnerBanner,
} from "@/components/ui";
import TeamPublic from "@/components/team-public";
import { upgrade, type Tournament } from "@/lib/engine";
import { watch, type Stored } from "@/lib/store";
import { toPublic, type PublicTeamEvent, type TeamEvent } from "@/lib/teams";

type Shown = Tournament | PublicTeamEvent;

/** A draw this recent is played as it arrives. An older one waits in the history. */
const FRESH_DRAW_MS = 2 * 60 * 1000;

const isTeam = (x: Stored): x is PublicTeamEvent | TeamEvent => x.kind === "team";

// On the director's own device the local copy is the full event, so strip it
// the same way the published copy is stripped.
const publicView = (x: Stored): Shown => (isTeam(x) ? ("public" in x ? x : toPublic(x)) : upgrade(x as Tournament));

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const [shown, setShown] = useState<Shown | null>(null);
  const [checked, setChecked] = useState(false);
  // The last round whose draw this viewer has watched or skipped.
  const [seenRound, setSeenRound] = useState(0);
  const first = useRef(true);

  useEffect(
    () =>
      watch<Shown>(
        id,
        (next) => {
          setChecked(true);
          if (!next) return;
          const view = publicView(next);
          if (first.current && !isTeam(view)) {
            first.current = false;
            // Arriving mid-tournament: only play the latest draw if it has just happened.
            const latest = view.draws.at(-1);
            const fresh = latest && view.status === "running" && Date.now() - latest.at < FRESH_DRAW_MS;
            if (latest) setSeenRound(fresh ? latest.round - 1 : latest.round);
          }
          setShown(view);
        },
        publicView,
      ),
    [id],
  );

  const team = shown && isTeam(shown) ? shown : null;
  const t = shown && !isTeam(shown) ? shown : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team && <span className="live-dot">Sign-up open</span>}
          {t && (
            <span className={`live-dot${t.status === "running" ? "" : " off"}`}>
              {t.status === "running" ? "Live" : t.status === "done" ? "Finished" : "Starting soon"}
            </span>
          )}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {team ? (
          <TeamPublic e={team} />
        ) : !t ? (
          <p className="empty">{checked ? "This tournament hasn't been published yet. Check back in a moment." : "Loading"}</p>
        ) : (
          <LiveTournament t={t} seenRound={seenRound} onSeen={setSeenRound} />
        )}
      </div>
    </main>
  );
}

function LiveTournament({ t, seenRound, onSeen }: { t: Tournament; seenRound: number; onSeen: (round: number) => void }) {
  const [replay, setReplay] = useState<number | null>(null);
  const latest = t.draws.at(-1);
  const unseen = latest && latest.round > seenRound ? latest : null;
  const playing = replay != null ? t.draws.find((d) => d.round === replay) : unseen;
  const latestRound = latest?.round ?? 0;

  const finish = useCallback(() => {
    if (replay != null) setReplay(null);
    else onSeen(latestRound);
  }, [replay, latestRound, onSeen]);

  return (
    <>
      <RoundHead t={t} />
      <Sights />
      {playing ? (
        <DrawReveal key={playing.round} t={t} draw={playing} onDone={finish} />
      ) : (
        <div className="live-grid">
          <div className="stack">
            <WinnerBanner t={t} />
            {t.status === "setup" && (
              <p className="empty">Sign-up is open. Stay on this page to watch the round 1 draw when play starts.</p>
            )}
            <RoundBoard t={t} />
            <DrawHistory t={t} onReplay={setReplay} />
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
