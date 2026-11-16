"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo, RoundBoard, RoundHead, Sights, StandingsList, ThemeToggle, WinnerBanner } from "@/components/ui";
import type { Tournament } from "@/lib/engine";
import { watch } from "@/lib/store";

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const [t, setT] = useState<Tournament | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(
    () =>
      watch(id, (next) => {
        if (next) setT(next);
        setChecked(true);
      }),
    [id],
  );

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {t && <span className={`live-dot${t.status === "running" ? "" : " off"}`}>{t.status === "running" ? "Live" : t.status === "done" ? "Finished" : "Starting soon"}</span>}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {!t ? (
          <p className="empty">{checked ? "This tournament hasn't been published yet. Check back in a moment." : "Loading"}</p>
        ) : (
          <>
            <RoundHead t={t} />
            <Sights />
            <div className="live-grid">
              <div className="stack">
                <WinnerBanner t={t} />
                {t.status === "setup" && <p className="empty">Sign-up is open. The draw appears here when round 1 starts.</p>}
                <RoundBoard t={t} />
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
