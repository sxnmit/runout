"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DrawHistory, DrawReveal, livesDrawView, type DrawView } from "@/components/draw";
import {
  Logo,
  RoundBoard,
  RoundHead,
  Sights,
  StandingsList,
  ThemeToggle,
  WinnerBanner,
} from "@/components/ui";
import TeamPublic from "@/components/team-public";
import { toPublic as toPublicTournament, upgrade, type PublicTournament, type Tournament } from "@/lib/engine";
import { watch, type Stored } from "@/lib/store";
import { toPublic, type PublicTeamEvent, type TeamEvent } from "@/lib/teams";

type Shown = PublicTournament | PublicTeamEvent;

/** A draw this recent is played as it arrives. An older one waits in the history. */
const FRESH_DRAW_MS = 2 * 60 * 1000;

const isTeam = (x: Stored): x is PublicTeamEvent | TeamEvent => x.kind === "team";

// On the director's own device the local copy is the full event, so strip it
// the same way the published copy is stripped. Copies published by older
// versions are brought up to date first.
function publicView(x: Stored): Shown {
  if (isTeam(x)) return "public" in x ? x : toPublic(x);
  const t = x as Tournament | PublicTournament;
  return t.v === 3 && !("seed" in t) ? t : toPublicTournament(upgrade(t as Tournament));
}

const latestDraw = (t: PublicTournament): DrawView | null => {
  const latest = t.draws.at(-1);
  return latest ? livesDrawView(t, latest) : null;
};

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const [shown, setShown] = useState<Shown | null>(null);
  const [checked, setChecked] = useState(false);
  // The last draw this viewer has watched or skipped.
  const [seenDraw, setSeenDraw] = useState("");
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
            const latest = latestDraw(view);
            const fresh = latest && view.status === "running" && Date.now() - latest.at < FRESH_DRAW_MS;
            if (latest && !fresh) setSeenDraw(latest.key);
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
