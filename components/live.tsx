"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo, TableBoard, EventHead, Sights, StandingsList, ThemeToggle, WinnerBanner } from "@/components/ui";
import TeamPublic from "@/components/team-public";
import type { Tournament } from "@/lib/engine";
import { watch, type Stored } from "@/lib/store";
import { toPublic, type PublicTeamEvent, type TeamEvent } from "@/lib/teams";

type Shown = Tournament | PublicTeamEvent;

// On the director's own device the local copy is the full event, so strip it
// the same way the published copy is stripped.
const publicView = (x: Stored): Shown =>
  x.kind === "team" && !("public" in x) ? toPublic(x as TeamEvent) : (x as Shown);

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const [shown, setShown] = useState<Shown | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(
    () =>
      watch<Shown>(
        id,
        (next) => {
          if (next) setShown(next);
          setChecked(true);
        },
        publicView,
      ),
    [id],
  );
  const team = shown && "kind" in shown && shown.kind === "team" ? shown : null;
  const t = shown && !team ? (shown as Tournament) : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team && <span className="live-dot">Sign-up open</span>}
          {t && <span className={`live-dot${t.status === "running" ? "" : " off"}`}>{t.status === "running" ? "Live" : t.status === "done" ? "Finished" : "Starting soon"}</span>}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {team ? (
          <TeamPublic e={team} />
        ) : t && t.v !== 2 ? (
          <p className="empty">This tournament was started on an older version. It will show here once the director opens it.</p>
        ) : !t ? (
          <p className="empty">{checked ? "This tournament hasn't been published yet. Check back in a moment." : "Loading"}</p>
        ) : (
          <>
            <EventHead t={t} />
            <Sights />
            <div className="live-grid">
              <div className="stack">
                <WinnerBanner t={t} />
                {t.status === "setup" && <p className="empty">Sign-up is open. The first draw appears here when play starts.</p>}
                <TableBoard t={t} />
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <span className="label muted">{t.status === "setup" ? "Signed up" : "Standings"}</span>
                <StandingsList t={t} />
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
