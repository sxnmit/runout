"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { DrawHistory, DrawReveal, latestDraw, livesDrawView, useEventWithDraws, type DrawView } from "@/components/draw";
import { Logo, ThemeToggle } from "@runout/ui";
import { RoundBoard, RoundHead, Sights, StandingsList, StatusDot, WinnerBanner } from "@/components/ui";
import TeamPublic from "@/components/team-public";
import type { PublicTournament } from "@runout/domain/engine";
import { signupStage, spotsLeft, type SignupStage } from "@runout/domain/signup";
import { useHydrated } from "@/lib/hydrated";
import type { SignupInfo } from "@/lib/signup-api";
import { loadLocal } from "@/lib/store";
import { useSignupInfo } from "@/lib/use-signup-info";
import { isTeam } from "@/lib/use-public-event";

export default function Live() {
  const { id } = useParams<{ id: string }>();
  const { event, checked, seenDraw, setSeenDraw } = useEventWithDraws(id);
  // Asked only before a lives event starts. The rest of the page shows from local data and never waits on it.
  const signup = useSignupInfo(event && !isTeam(event) && event.status === "setup" ? id : null);

  const team = event && isTeam(event) ? event : null;
  const t = event && !isTeam(event) ? event : null;

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          {team && <span className="live-dot">Sign-up open</span>}
          {t && <LivesBadge t={t} stage={stageOf(t, signup)} />}
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {team ? (
          <TeamPublic e={team} />
        ) : !t ? (
          <p className="empty">{checked ? "This tournament hasn't been published yet. Check back in a moment." : "Loading"}</p>
        ) : (
          <LiveTournament t={t} signup={signup} seenDraw={seenDraw} onSeen={setSeenDraw} />
        )}
      </div>
    </main>
  );
}

/** Where sign-up stands, or undefined until the database has answered. */
function stageOf(t: PublicTournament, info: SignupInfo | null | undefined): SignupStage | undefined {
  if (t.status !== "setup") return "started";
  if (info === undefined) return undefined;
  return signupStage(info?.started ?? false, info && { open: info.open, cap: info.cap, confirmed: info.confirmed.length });
}

/** The header badge: whether players can sign up before the start, then whether play is live. */
function LivesBadge({ t, stage }: { t: PublicTournament; stage: SignupStage | undefined }) {
  if (stage === "open") return <span className="live-dot">Sign-up open</span>;
  if (stage === "full") return <span className="live-dot">Waiting list open</span>;
  if (stage === "closed") return <span className="live-dot off">Sign-up closed</span>;
  return <StatusDot status={t.status} />;
}

function LiveTournament({
  t,
  signup,
  seenDraw,
  onSeen,
}: {
  t: PublicTournament;
  signup: SignupInfo | null | undefined;
  seenDraw: string;
  onSeen: (key: string) => void;
}) {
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
            {t.status === "setup" ? (
              // Polite live region: a player already on the page hears sign-ups open, fill or close.
              <div className="stack" aria-live="polite">
                <SignupBanner id={t.id} stage={stageOf(t, signup)} info={signup} />
                <p className="small muted">Stay on this page to watch the round 1 draw when play starts.</p>
              </div>
            ) : (
              <RoundBoard t={t} />
            )}
            <DrawHistory views={t.draws.map((d) => livesDrawView(t, d))} onReplay={setReplay} />
            <Link className="link-btn" href={`/live/${t.id}/board`}>
              Big-screen board
            </Link>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            {/* Before the start this is the director's player list, which sign-ups join once the director adds them. */}
            <span className="label muted">{t.status === "setup" ? `Players (${t.players.length})` : "Standings"}</span>
            {t.status === "setup" && t.players.length === 0 ? <p className="empty">No players yet.</p> : <StandingsList t={t} />}
          </div>
        </div>
      )}
    </>
  );
}

/** How to sign up before the start: a button to the sign-up form while it takes players, a plain note once it is closed. */
function SignupBanner({ id, stage, info }: { id: string; stage: SignupStage | undefined; info: SignupInfo | null | undefined }) {
  const hydrated = useHydrated();
  // Only the director's own device keeps the event.
  const isDirector = useMemo(() => hydrated && loadLocal(id) !== null, [hydrated, id]);

  // The cap counts online sign-ups only (players the director adds by hand are not in it), so the banner says "online".
  if (info && (stage === "open" || stage === "full")) {
    const left = spotsLeft(info.cap, info.confirmed.length);
    return (
      <div className="banner stack" style={{ gap: 8 }}>
        <h2 className="label">{stage === "full" ? "Online spots are full" : "Sign-ups are open"}</h2>
        <p>
          {stage === "full"
            ? "You can still join the waiting list. The host will contact you if a spot opens up."
            : left == null
              ? `${info.confirmed.length} signed up online so far.`
              : `${left} of ${info.cap} online spots left.`}
        </p>
        <Link className="btn primary" href={`/join/${id}`}>
          {stage === "full" ? "Join the waiting list" : "Sign up"}
        </Link>
      </div>
    );
  }

  // Closed, or never opened, once the database has answered.
  const directorNote = isDirector && (stage === "closed" || stage === "none") && (
    <p className="small muted">
      Only you see this: sign-ups aren&apos;t open, so players can watch this page but can&apos;t sign up from it.{" "}
      <Link className="text-link" href={`/t/${id}?tab=signups`}>Open them in the Sign-ups tab</Link>.
    </p>
  );

  if (stage === "closed") {
    return (
      <>
        {/* Quieter than the open banner: there is nothing for a player to do here. */}
        <div className="banner quiet stack" style={{ gap: 4 }}>
          <h2 className="label">Sign-ups are closed</h2>
          <p>Ask the host if you&apos;d like to play.</p>
        </div>
        {directorNote}
      </>
    );
  }
  return directorNote || null;
}
