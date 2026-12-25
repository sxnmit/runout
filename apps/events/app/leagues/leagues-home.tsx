"use client";

// /leagues (docs/specs/leagues.md, L8 and issue 320): the way into leagues.
// Leagues near you (leagues-near.tsx), start a league, open one by its link,
// join a team with a captain's link, and My leagues: the leagues and teams
// this device holds codes for, plus, when signed in, every team the account's
// player records are on.

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient, accessToken } from "@/lib/auth";
import { leagueCall, type LeagueResult } from "@/lib/leagues/api";
import { deviceStore, readSaved, type Saved } from "@/lib/leagues/saved";
import type { MyLeaguesReply } from "@/lib/leagues/types";
import { STATUS_WORDS, codeFromHash, leagueIdFrom } from "@/lib/leagues/view";
import { LeagueFrame } from "./shared";
import { LeaguesNear } from "./leagues-near";

export default function LeaguesHome() {
  return (
    <LeagueFrame eyebrow="Pool leagues" title="Leagues">
      <div className="btn-row">
        <Link href="/leagues/new" className="btn primary">
          Start a league
        </Link>
      </div>
      <LeaguesNear />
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
  useEffect(() => {
    // Codes on this device and the account's leagues are read once the page is in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(readSaved(deviceStore()));
    let live = true;
    (async () => {
      const auth = authClient();
      if (!auth) return live && setSigned({ kind: "off" });
      const token = await accessToken(auth.auth);
      if (!token) return live && setSigned({ kind: "signed-out" });
      const result = await leagueCall<MyLeaguesReply>("GET", "/me", { key: token });
      if (live) setSigned({ kind: "read", result });
    })();
    return () => {
      live = false;
    };
  }, []);

  const rows = signed.kind === "read" && signed.result.ok ? signed.result.data.rows : [];
  const onDevice = new Set(saved.teams.map((t) => t.teamId));
  return (
    <section className="stack" aria-label="My leagues">
      <h2 className="lg-sub">My leagues</h2>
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
      {saved.teams.length > 0 && (
        <div className="card stack">
          <span className="small muted">Your teams on this device</span>
          <ul className="lg-plain">
            {saved.teams.map((t) => (
              <li key={t.teamId} className="lg-row">
                <span>
                  {t.name} <span className="small muted">· {t.captainCode ? "captain" : "player"}</span>
                </span>
                <Link className="btn small" href={`/leagues/team/${t.leagueId}/${t.seasonId}/${t.teamId}`}>
                  Team page
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {signed.kind === "read" && !signed.result.ok && (
        <p className="field-error" role="alert">
          {signed.result.error.message}
        </p>
      )}
      {rows.filter((r) => !onDevice.has(r.team.id)).length > 0 && (
        <div className="card stack">
          <span className="small muted">On your account</span>
          <ul className="lg-plain">
            {rows
              .filter((r) => !onDevice.has(r.team.id))
              .map((r) => (
                <li key={r.rosterId} className="lg-row">
                  <span>
                    {r.team.name}
                    <span className="small muted">
                      {" "}
                      · {r.league.name}, {r.season.name} · {r.leftAt ? "left" : r.role === "captain" ? "captain" : "player"} ·{" "}
                      {STATUS_WORDS[r.season.status as keyof typeof STATUS_WORDS] ?? r.season.status}
                    </span>
                  </span>
                  <Link className="btn small" href={`/leagues/${r.league.id}`}>
                    League
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      )}
      {signed.kind === "signed-out" && (
        <p className="small muted">
          <Link href="/account">Sign in</Link> to see every league team linked to your account, on any device.
        </p>
      )}
      {saved.leagues.length === 0 && saved.teams.length === 0 && rows.length === 0 && signed.kind !== "loading" && (
        <p className="empty">No leagues yet. Start one, or open your captain&apos;s join link.</p>
      )}
    </section>
  );
}
