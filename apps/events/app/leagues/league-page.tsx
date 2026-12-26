"use client";

// A league's public page (docs/specs/leagues.md, L8): seasons, divisions,
// standings, the schedule and results, and the playoffs. No key is needed and
// none is shown: only names, scores and dates. While a season takes teams, a
// captain can make a team here.

import Link from "next/link";
import { useEffect, useState } from "react";
import { leaguePath } from "@/lib/leagues/api";
import { deviceStore, leagueKeyOf, readSaved, saveTeam, type Saved } from "@/lib/leagues/saved";
import { madeAndLink } from "@/lib/device-access-browser";
import type { NewTeamReply, PublicLeague } from "@/lib/leagues/types";
import { STATUS_WORDS, WEEKDAYS, dayLabel } from "@/lib/leagues/view";
import { MadeTeam, NewTeamForm } from "./new-team";
import { Bracket, LeagueFrame, Problem, ScheduleList, StandingsTables, useLeagueRead, useSeasonViews } from "./shared";

type Tab = "standings" | "schedule" | "playoffs" | "teams";

export default function LeaguePage({ leagueId, seasonId, startTeam = false }: { leagueId: string; seasonId?: string; startTeam?: boolean }) {
  const { result, reload } = useLeagueRead<{ league: PublicLeague }>(leaguePath(leagueId));
  const [saved, setSaved] = useState<Saved>({ leagues: [], teams: [] });
  useEffect(() => {
    // Codes on this device decide which links to offer; read once in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(readSaved(deviceStore()));
  }, []);
  const [picked, setPicked] = useState<string | null>(seasonId ?? null);
  const league = result?.ok ? result.data.league : null;
  const shown = league?.seasons.filter((s) => s.status !== "draft") ?? [];
  const season = shown.find((s) => s.id === picked) ?? shown.filter((s) => s.status !== "cancelled").at(-1) ?? shown.at(-1) ?? null;

  if (result === undefined) return <LeagueFrame eyebrow="League" title="Loading…">{null}</LeagueFrame>;
  if (!league)
    return (
      <LeagueFrame eyebrow="League" title="League not found">
        <p className="banner warn" role="alert">
          {result.ok ? "No such league." : result.error.message}
        </p>
        <Link href="/leagues" className="btn">
          Back to leagues
        </Link>
      </LeagueFrame>
    );

  const myTeams = saved.teams.filter((t) => t.leagueId === league.id && t.seasonId === season?.id);
  return (
    <LeagueFrame eyebrow="League" title={league.name}>
      <div className="btn-row">
        {leagueKeyOf(saved, league.id) && (
          <Link href={`/leagues/${league.id}/manage`} className="btn small">
            Run this league
          </Link>
        )}
        {myTeams.map((t) => (
          <Link key={t.teamId} href={`/leagues/team/${t.leagueId}/${t.seasonId}/${t.teamId}`} className="btn small primary">
            {t.name}
          </Link>
        ))}
      </div>
      {league.archived && <p className="banner">This league is archived.</p>}
      {shown.length > 1 && (
        <div className="lg-pills" role="group" aria-label="Pick a season">
          {shown.map((s) => (
            <button key={s.id} type="button" className="btn small" aria-pressed={s.id === season?.id} onClick={() => setPicked(s.id)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      {!season ? (
        <p className="empty">No season is out yet. Check back soon.</p>
      ) : (
        <SeasonView key={season.id} league={league} seasonId={season.id} startTeam={startTeam && season.id === seasonId} myTeamIds={myTeams.map((t) => t.teamId)} onTeam={reload} onSaved={() => setSaved(readSaved(deviceStore()))} />
      )}
    </LeagueFrame>
  );
}

function SeasonView({
  league,
  seasonId,
  startTeam,
  myTeamIds,
  onTeam,
  onSaved,
}: {
  league: PublicLeague;
  seasonId: string;
  startTeam: boolean;
  myTeamIds: string[];
  onTeam: () => Promise<void>;
  onSaved: () => void;
}) {
  const season = league.seasons.find((s) => s.id === seasonId) as PublicLeague["seasons"][number];
  const played = season.status === "running" || season.status === "playoffs" || season.status === "done";
  const views = useSeasonViews(league.id, played ? season.id : null);
  const [tab, setTab] = useState<Tab>(played ? "standings" : "teams");
  const [made, setMade] = useState<NewTeamReply | null>(null);
  const [adding, setAdding] = useState(startTeam && season.status === "open");
  const tabs: Tab[] = played ? (season.status === "running" ? ["standings", "schedule", "teams"] : ["standings", "schedule", "playoffs", "teams"]) : ["teams"];
  const highlight = myTeamIds[0] ?? null;

  return (
    <div className="stack">
      <section className="card stack" aria-label={`Season ${season.name}`}>
        <div className="lg-row">
          <h2 className="lg-sub">{season.name}</h2>
          <span className="lg-tag">{STATUS_WORDS[season.status]}</span>
        </div>
        <p className="small muted">
          {season.gameType} · {WEEKDAYS[season.weekday]} nights from {dayLabel(season.startsOn)} · {season.gamesPerMatch} games a match ·{" "}
          {season.divisions.length === 1 ? "1 division" : `${season.divisions.length} divisions`} · {season.teams.filter((t) => !t.withdrawn).length} teams
        </p>
      </section>
      {tabs.length > 1 && (
        <nav className="tabs" aria-label="Season">
          {tabs.map((t) => (
            <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}>
              {t === "standings" ? "Standings" : t === "schedule" ? "Schedule" : t === "playoffs" ? "Playoffs" : "Teams"}
            </button>
          ))}
        </nav>
      )}
      {tab === "standings" &&
        (views.standings === undefined ? (
          <p className="muted">Loading standings…</p>
        ) : views.standings.ok ? (
          <StandingsTables view={views.standings.data} highlight={highlight} />
        ) : (
          <Problem text={views.standings.error.message} />
        ))}
      {tab === "schedule" &&
        (views.schedule === undefined ? (
          <p className="muted">Loading the schedule…</p>
        ) : views.schedule.ok ? (
          <ScheduleList fixtures={views.schedule.data.fixtures} divisions={views.schedule.data.divisions} />
        ) : (
          <Problem text={views.schedule.error.message} />
        ))}
      {tab === "playoffs" && (views.playoffs?.ok ? <Bracket view={views.playoffs.data} /> : <Problem text={views.playoffs?.ok === false ? views.playoffs.error.message : null} />)}
      {tab === "teams" && (
        <section className="stack" aria-label="Teams">
          {season.status === "open" && !made && (
            <div className="card stack">
              <h3 className="lg-sub">Captain a team</h3>
              <p className="small">This season is taking teams. Make yours, then share the join link with your players.</p>
              {adding ? (
                <NewTeamForm
                  leagueId={league.id}
                  season={season}
                  onCancel={() => setAdding(false)}
                  onMade={async (r) => {
                    madeAndLink("team", r.team.id, r.captainCode);
                    saveTeam(deviceStore(), {
                      leagueId: league.id,
                      seasonId: season.id,
                      teamId: r.team.id,
                      name: r.team.name,
                      captainCode: r.captainCode,
                      joinCode: r.joinCode,
                      rosterId: r.team.roster[0]?.id,
                      leaveCode: r.leaveCode,
                    });
                    onSaved();
                    setMade(r);
                    setAdding(false);
                    await onTeam();
                  }}
                />
              ) : (
                <button type="button" className="btn primary" onClick={() => setAdding(true)}>
                  Make a team
                </button>
              )}
            </div>
          )}
          {made && <MadeTeam reply={made} leagueId={league.id} />}
          {season.divisions.map((d) => {
            const teams = season.teams.filter((t) => t.divisionId === d.id);
            return (
              <div key={d.id} className="card stack">
                <h3 className="lg-sub">{d.name}</h3>
                {teams.length === 0 ? (
                  <p className="empty">No teams yet.</p>
                ) : (
                  <ul className="lg-plain">
                    {teams.map((t) => (
                      <li key={t.id} className="lg-row">
                        <span>
                          {t.name}
                          {t.withdrawn && <span className="lg-tag warn"> Withdrawn</span>}
                        </span>
                        <span className="small muted">{t.players === 1 ? "1 player" : `${t.players} players`}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
