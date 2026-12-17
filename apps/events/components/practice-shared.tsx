"use client";

// A shared drill (/practice/shared/<token>, issue #293): the drill's text and
// scoring as its owner wrote it, with no sign-in and nothing about the owner.
// A signed-in player can save a copy into their own library.

import Link from "next/link";
import { useEffect, useState } from "react";
import { Logo } from "@runout/ui";
import type { DrillReply, SharedDrillReply } from "@runout/api/contract";
import { practiceCall } from "@/lib/practice-api";
import { practiceToken } from "@/lib/practice-auth";
import { KIND_NAMES, LEVEL_NAMES, SKILL_NAMES } from "@/lib/practice-view";
import "@/app/practice.css";

export default function SharedDrill({ token: link }: { token: string }) {
  const [drill, setDrill] = useState<SharedDrillReply | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState<string | null>(null);
  const [saved, setSaved] = useState<DrillReply | null>(null);
  useEffect(() => {
    let live = true;
    practiceCall<SharedDrillReply>("GET", `/shared/${encodeURIComponent(link)}`).then((r) => {
      if (!live) return;
      setDrill(r.ok ? r.data : null);
      if (!r.ok) setProblem(r.error.message);
    });
    practiceToken().then((t) => live && setSignedIn(t));
    return () => {
      live = false;
    };
  }, [link]);
  const save = async () => {
    const r = await practiceCall<DrillReply>("POST", `/shared/${encodeURIComponent(link)}/copy`, { token: signedIn });
    if (r.ok) setSaved(r.data);
    else setProblem(r.error.message);
  };
  return (
    <main className="app">
      <header className="top">
        <Link href="/" aria-label="Runout home">
          <Logo />
        </Link>
      </header>
      <div className="content stack">
        <span className="eyebrow">A drill shared with you</span>
        {drill === undefined && <p className="empty">Loading</p>}
        {drill === null && (
          <div className="card stack">
            <h1 className="title">This drill isn&apos;t shared any more</h1>
            <p className="muted">{problem}</p>
            <Link className="btn" href="/practice">
              See the drill library
            </Link>
          </div>
        )}
        {drill && (
          <article className="card stack practice-drill">
            <h1 className="title">{drill.name}</h1>
            <span className="small muted">
              {SKILL_NAMES[drill.skill]} · {LEVEL_NAMES[drill.level]} · {drill.scoreKind === "time" ? KIND_NAMES.time : drill.scoreKind === "count" ? `${drill.outOf} tries` : `Out of ${drill.outOf} points`}
            </span>
            <p className="practice-text">{drill.setup}</p>
            {drill.goal && <p className="small">{drill.goal}</p>}
            {saved ? (
              <p className="banner" role="status">
                Saved to your drills as {saved.name}. <Link href="/practice">Open practice</Link>
              </p>
            ) : signedIn ? (
              <button type="button" className="btn primary" onClick={save}>
                Save to my drills
              </button>
            ) : (
              <p className="small muted">Sign in to Runout to save a copy to your drills and log your scores.</p>
            )}
            {problem && drill && (
              <p className="field-error" role="alert">
                {problem}
              </p>
            )}
          </article>
        )}
      </div>
    </main>
  );
}
