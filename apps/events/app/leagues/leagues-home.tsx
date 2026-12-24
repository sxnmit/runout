"use client";

// /leagues (docs/specs/leagues.md, L8 and issue 320): the way into leagues.
// Start a league, open one by its link, join a team with a captain's link,
// and My leagues: the leagues and teams this device holds codes for, plus,
// when signed in, every team the account's player records are on (GET
// /api/v1/leagues/me, the phone's My leagues route), each with its team page
// and next match (lib/leagues/mine.ts).

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient, accessToken } from "@/lib/auth";
import { leagueCall, seasonPath, type LeagueResult } from "@/lib/leagues/api";
import { myTeams, nextLine, nextMatch, seasonsToRead, type MyTeamItem, type NextMatch } from "@/lib/leagues/mine";
import { deviceStore, readSaved, type Saved } from "@/lib/leagues/saved";
import type { MyLeaguesReply, ScheduleView } from "@/lib/leagues/types";
import { codeFromHash, leagueIdFrom, localToday } from "@/lib/leagues/view";
import { LeagueFrame } from "./shared";

export default function LeaguesHome() {
  return (
    <LeagueFrame eyebrow="Pool leagues" title="Leagues">
      <div className="btn-row">
        <Link href="/leagues/new" className="btn primary">
          Start a league
        </Link>
      </div>
      <OpenLeague />
      <MyLeagues />
    </LeagueFrame>
  );
}

function OpenLeague() {
  const id = useId();
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        const hashAt = text.indexOf("#");
        const code = text.includes("/leagues/team/join") && hashAt >= 0 ? codeFromHash(text.slice(hashAt)) : null;
        if (code) return router.push(`/leagues/team/join#${encodeURIComponent(code)}`);
        const league = leagueIdFrom(text);
        if (league) return router.push(`/leagues/${league}`);
        setError("Paste a league link or a team's join link.");
      }}
    >
      <h2 className="lg-sub">Open a league or join a team</h2>
      <label className="field" htmlFor={id}>
        <span>League link or join link</span>
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={error ? true : undefined} />
        {error && <span className="field-error">{error}</span>}
      </label>
      <button type="submit" className="btn">
        Open
      </button>
    </form>
  );
}

type Signed = { kind: "loading" } | { kind: "off" } | { kind: "signed-out" } | { kind: "read"; result: LeagueResult<MyLeaguesReply> };

function MyLeagues() {
  const [saved, setSaved] = useState<Saved>({ leagues: [], teams: [] });
  const [signed, setSigned] = useState<Signed>({ kind: "loading" });
  const [nexts, setNexts] = useState<Map<string, NextMatch | null>>(new Map());
  useEffect(() => {
    // Codes on this device and the account's leagues are read once the page is in the browser.
    const device = readSaved(deviceStore());
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(device);
    let live = true;
    (async () => {
      const auth = authClient();
      if (!auth) return live && setSigned({ kind: "off" });
      const token = await accessToken(auth.auth);
      if (!token) return live && setSigned({ kind: "signed-out" });
      const result = await leagueCall<MyLeaguesReply>("GET", "/me", { key: token });
      if (!live) return;
      setSigned({ kind: "read", result });
      if (!result.ok) return;
      // Each current team's next match, from its season's public schedule (the phone's Home card does the same).
      const { current } = myTeams(result.data, device.teams);
      const found = new Map<string, NextMatch | null>();
      const today = localToday();
      await Promise.all(
        seasonsToRead(current).map(async (s) => {
          const schedule = await leagueCall<ScheduleView>("GET", `${seasonPath(s.leagueId, s.seasonId)}/schedule`);
          if (!schedule.ok) return;
          for (const t of current) if (t.seasonId === s.seasonId) found.set(t.key, nextMatch(schedule.data.fixtures, t.teamId, today));
        }),
      );
      if (live) setNexts(found);
    })();
    return () => {
      live = false;
    };
  }, []);

  const reply = signed.kind === "read" && signed.result.ok ? signed.result.data : null;
  const teams = myTeams(reply, saved.teams);
  const none = saved.leagues.length + teams.current.length + teams.past.length + teams.onDevice.length === 0;
  return (
    <section className="stack" aria-label="My leagues">
      <h2 className="lg-sub">My leagues</h2>
      {signed.kind === "loading" && (
        <p className="small muted" role="status">
          Loading your teams…
        </p>
      )}
      {signed.kind === "signed-out" && (
        <div className="card stack">
          <p className="small">Sign in to see every league team on your account, on any device.</p>
          <div className="btn-row">
            <Link href="/account/sign-in" className="btn primary">
              Sign in
            </Link>
          </div>
        </div>
      )}
      {signed.kind === "read" && !signed.result.ok && (
        <p className="banner warn" role="alert">
          Couldn&apos;t load your account&apos;s teams. {signed.result.error.message}
        </p>
      )}
      {saved.leagues.length > 0 && (
        <div className="card stack">
          <span className="small muted">Leagues you run from this device</span>
          <ul className="lg-plain">
            {saved.leagues.map((l) => (
              <li key={l.id} className="lg-row">
                <span>{l.name}</span>
                <Link className="btn small" href={`/leagues/${l.id}/manage`}>
                  Run it
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <TeamList title="This season" items={teams.current} nexts={nexts} />
      <TeamList title={signed.kind === "read" ? "On this device, not on your account yet" : "Your teams on this device"} items={teams.onDevice} nexts={nexts} />
      <TeamList title="Past" items={teams.past} nexts={nexts} />
      {none && signed.kind !== "loading" && (
        <p className="empty">
          {signed.kind === "read" ? "No league teams on your account yet. Ask your captain for the team's join link." : "No leagues yet. Start one, or open your captain's join link."}
        </p>
      )}
    </section>
  );
}

function TeamList({ title, items, nexts }: { title: string; items: MyTeamItem[]; nexts: Map<string, NextMatch | null> }) {
  if (items.length === 0) return null;
  return (
    <div className="card stack" role="group" aria-label={title}>
      <span className="small muted">{title}</span>
      <ul className="lg-plain">
        {items.map((t) => {
          const where = [t.leagueName, t.seasonName, t.divisionName].filter(Boolean).join(" · ");
          const next = nexts.get(t.key);
          return (
            <li key={t.key} className="lg-row lg-myteam">
              <div className="stack lg-myteam-text">
                <span className="lg-myteam-name">
                  {t.teamName}
                  {t.withdrawn && <span className="lg-tag warn"> · Withdrawn</span>}
                </span>
                {where && <span className="small muted">{where}</span>}
                <span className="small muted">{[t.roleWord, t.statusWord].filter(Boolean).join(" · ")}</span>
                {next && <span className="small">Next match: {nextLine(next)}</span>}
              </div>
              <div className="btn-row">
                <Link className="btn small" href={t.teamHref} aria-label={`Team page, ${t.teamName}`}>
                  Team page
                </Link>
                {t.leagueHref && t.leagueName && (
                  <Link className="btn small" href={t.leagueHref} aria-label={`League page, ${t.leagueName}`}>
                    League
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
