"use client";

// A team's page (docs/specs/leagues.md, L8). A captain (with the captain code
// on this device) runs the roster, shares the join link, enters results and
// confirms or disputes the other side's. A player (with their leave code)
// sees the team's matches and can leave. Anyone else can paste a captain code.

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { fixturePath, leagueCall, leaguePath, teamPath } from "@/lib/leagues/api";
import { deviceStore, forgetTeam, readSaved, saveTeam, teamOf, type SavedTeam } from "@/lib/leagues/saved";
import type { Fixture, LeagueSeason, PublicLeague, ResultReply, TeamView } from "@/lib/leagues/types";
import { RESULT_WORDS, STATUS_WORDS, dayLabel, enteredByTeam, joinLink, scoreBody, scoreLabel, sideOf, teamFixtures } from "@/lib/leagues/view";
import { carriedTeam, latestOf, newCodeAfterChange, teamPagePath, type LaterTeam } from "@/lib/leagues/next-season";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import { CopyButton, LeagueFrame, Problem, StandingsTables, useLeagueRead, useSeasonViews } from "../shared";

export default function TeamPage({ leagueId, seasonId, teamId }: { leagueId: string; seasonId: string; teamId: string }) {
  const [mine, setMine] = useState<SavedTeam | null | undefined>(undefined);
  const refreshSaved = useCallback(() => setMine(teamOf(readSaved(deviceStore()), teamId)), [teamId]);
  useEffect(() => {
    // The codes this device holds for the team; read once in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshSaved();
  }, [refreshSaved]);
  const { result, reload } = useLeagueRead<{ league: PublicLeague }>(leaguePath(leagueId));
  const league = result?.ok ? result.data.league : null;
  const season = league?.seasons.find((s) => s.id === seasonId) ?? null;
  const publicTeam = season?.teams.find((t) => t.id === teamId) ?? null;
  const [left, setLeft] = useState(false);

  if (result === undefined || mine === undefined) return <LeagueFrame eyebrow="Your team" title="Loading…">{null}</LeagueFrame>;
  if (!league || !season || !publicTeam)
    return (
      <LeagueFrame eyebrow="Your team" title="Team not found">
        <p className="banner warn" role="alert">
          {result.ok ? "This team isn't in that league any more." : result.error.message}
        </p>
        <Link href="/leagues" className="btn">
          Back to leagues
        </Link>
      </LeagueFrame>
    );
  if (left)
    return (
      <LeagueFrame eyebrow={league.name} title={publicTeam.name}>
        <p className="banner" role="status">
          You left {publicTeam.name}. Any games you played stay in the results.
        </p>
        <Link href={`/leagues/${league.id}`} className="btn">
          League page
        </Link>
      </LeagueFrame>
    );

  return (
    <LeagueFrame eyebrow={`${league.name} · ${season.name}`} title={publicTeam.name}>
      <div className="btn-row">
        <Link href={`/leagues/${league.id}`} className="btn small">
          League page
        </Link>
        <span className="lg-tag">{STATUS_WORDS[season.status]}</span>
        {publicTeam.withdrawn && <span className="lg-tag warn">Withdrawn</span>}
      </div>
      {mine?.captainCode ? (
        <Captain league={league} season={season} saved={mine} onChange={reload} onSaved={refreshSaved} />
      ) : (
        <>
          {!mine?.leaveCode && <CodeForm leagueId={leagueId} seasonId={seasonId} teamId={teamId} name={publicTeam.name} onSaved={refreshSaved} />}
          <Matches league={league} season={season} teamId={teamId} saved={null} />
          {mine?.leaveCode && mine.rosterId && (
            <LeaveTeam
              path={`${teamPath(leagueId, seasonId, teamId)}/players/${encodeURIComponent(mine.rosterId)}`}
              code={mine.leaveCode}
              started={season.status !== "draft" && season.status !== "open"}
              onLeft={() => {
                forgetTeam(deviceStore(), teamId);
                setLeft(true);
              }}
            />
          )}
        </>
      )}
    </LeagueFrame>
  );
}

/** A captain code this device holds that the team no longer takes: the code changed (decision 0048 D-N03), and the operator has the new one. */
const codeProblem = (error: { code: string; message: string }) => (error.code === "wrong-key" || error.code === "no-key" ? CARRY_WORDS.codeChanged : error.message);

function CodeForm({ leagueId, seasonId, teamId, name, onSaved }: { leagueId: string; seasonId: string; teamId: string; name: string; onSaved: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const code = text.trim().toLowerCase();
        const r = await leagueCall<{ team: TeamView }>("GET", teamPath(leagueId, seasonId, teamId), { key: code });
        if (!r.ok) return setError(r.error.code === "wrong-key" || r.error.code === "no-key" ? "That isn't this team's captain code." : r.error.message);
        saveTeam(deviceStore(), { leagueId, seasonId, teamId, name, captainCode: code });
        onSaved();
      }}
    >
      <p className="small">Captain of {name}? Paste your captain code to run the team on this device.</p>
      <label className="field" htmlFor={id}>
        <span>Captain code</span>
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={error ? true : undefined} />
        {error && <span className="field-error">{error}</span>}
      </label>
      <button type="submit" className="btn" disabled={!text.trim()}>
        Use this code
      </button>
    </form>
  );
}

function Captain({ league, season, saved, onChange, onSaved }: { league: PublicLeague; season: LeagueSeason; saved: SavedTeam; onChange: () => Promise<void>; onSaved: () => void }) {
  const path = teamPath(league.id, season.id, saved.teamId);
  const key = saved.captainCode as string;
  const [team, setTeam] = useState<TeamView | null>(null);
  const [later, setLater] = useState<LaterTeam | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState(saved.name);
  const [asking, setAsking] = useState(false);
  // A new captain code after a captain is taken off or steps down (decision 0048 D-N03), shown this once.
  const [newCode, setNewCode] = useState<{ code: string; said: string; kept: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await leagueCall<{ team: TeamView; later?: LaterTeam[] }>("GET", path, { key });
    if (r.ok) {
      setTeam(r.data.team);
      setLater(latestOf(r.data.later));
    }
    setProblem(r.ok ? null : codeProblem(r.error));
  }, [path, key]);
  useEffect(() => {
    // Reading the roster with the captain code is the screen's first sync.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const act = async (method: "POST" | "PATCH" | "DELETE", sub: string, body: unknown, done: string) => {
    setProblem(null);
    setNote("");
    const r = await leagueCall<{ team?: TeamView; joinCode?: string; captainCode?: string }>(method, `${path}${sub}`, { key, body });
    if (!r.ok) {
      setProblem(codeProblem(r.error));
      return r;
    }
    if (r.data.team) setTeam(r.data.team);
    setNote(done);
    await onChange();
    return r;
  };
  // A captain came off or stepped down: the old code stopped, so this device keeps the new one and shows it once.
  const keepNewCode = (r: Awaited<ReturnType<typeof act>>, said: string) => {
    const fresh = r.ok ? newCodeAfterChange(saved, r.data) : null;
    if (!fresh) return;
    setNewCode({ code: fresh.code, said, kept: saveTeam(deviceStore(), fresh.save) });
    onSaved();
  };

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const over = season.status === "done" || season.status === "cancelled";
  const captains = team?.roster.filter((p) => p.role === "captain").length ?? 0;

  return (
    <>
      <p className="small muted" role="status" aria-live="polite">
        {note}
      </p>
      <Problem text={problem} />
      {newCode && <NewCaptainCode {...newCode} onClose={() => setNewCode(null)} />}
      {later && <NextSeasonTeam saved={saved} later={later} />}
      {!over && !team?.withdrawn && (
        <section className="card stack" aria-label="Join link">
          <h2 className="lg-sub">Invite players</h2>
          {saved.joinCode ? (
            <>
              <p className="lg-key">{joinLink(origin, saved.joinCode)}</p>
              <p className="small muted">Anyone with this link can join until the team is full or the season starts. Share it with your team only.</p>
            </>
          ) : (
            <p className="small">This device doesn&apos;t have your join link. Make a new one; the old link stops working.</p>
          )}
          <div className="btn-row">
            {saved.joinCode && <CopyButton text={joinLink(origin, saved.joinCode)} label="Copy join link" />}
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const r = await act("POST", "/join-code", undefined, "New join link made. The old one no longer works.");
                if (r.ok && r.data.joinCode) {
                  saveTeam(deviceStore(), { ...saved, joinCode: r.data.joinCode });
                  onSaved();
                }
              }}
            >
              Make a new link
            </button>
          </div>
        </section>
      )}
      <section className="card stack" aria-label="Roster">
        <h2 className="lg-sub">Roster</h2>
        {!team ? (
          <p className="muted">Loading the roster…</p>
        ) : (
          <ul className="lg-plain">
            {team.roster.map((p) => (
              <li key={p.id} className="lg-row">
                <span>
                  {p.name} {p.role === "captain" && <span className="lg-tag ok">Captain</span>}
                </span>
                {!over && (
                  <span className="btn-row">
                    {p.role === "player" ? (
                      <button type="button" className="btn small" onClick={() => act("PATCH", `/players/${encodeURIComponent(p.id)}`, { role: "captain" }, `${p.name} is now a captain.`)}>
                        Make captain
                      </button>
                    ) : (
                      captains > 1 && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={async () =>
                            keepNewCode(await act("PATCH", `/players/${encodeURIComponent(p.id)}`, { role: "player" }, `${p.name} is no longer a captain.`), CARRY_WORDS.captainSteppedDown(p.name))
                          }
                        >
                          Step down
                        </button>
                      )
                    )}
                    {(p.role === "player" || captains > 1) && (
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={async () => keepNewCode(await act("DELETE", `/players/${encodeURIComponent(p.id)}`, undefined, `${p.name} is off the team.`), CARRY_WORDS.captainRemoved(p.name))}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">
          {season.rosterMin} to {season.rosterMax} players. Every captain uses the same captain code.
        </p>
      </section>
      <Matches league={league} season={season} teamId={saved.teamId} saved={saved} onSaved={onSaved} />
      {!over && !team?.withdrawn && (
        <section className="card stack" aria-label="Team settings">
          <h2 className="lg-sub">Team</h2>
          <form
            className="lg-score-inputs"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await act("PATCH", "", { name: name.trim() }, "Team renamed.");
              if (r.ok) {
                saveTeam(deviceStore(), { ...saved, name: name.trim() });
                onSaved();
              }
            }}
          >
            <label className="field" style={{ flex: 1, minWidth: 160 }}>
              <span>Team name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type="submit" className="btn small" disabled={!name.trim() || name.trim() === saved.name}>
              Rename
            </button>
          </form>
          {!asking ? (
            <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
              Withdraw the team
            </button>
          ) : (
            <div className="stack" role="group" aria-label="Withdraw the team?">
              <p className="small">
                {season.status === "open" || season.status === "draft"
                  ? "Withdrawing now removes the team and its roster."
                  : "Withdrawing now keeps your played results; every match left to play becomes a forfeit."}
              </p>
              <div className="btn-row">
                <button type="button" className="btn small danger" onClick={() => act("DELETE", "", undefined, "The team is withdrawn.").then(() => setAsking(false))}>
                  Withdraw the team
                </button>
                <button type="button" className="btn small" onClick={() => setAsking(false)}>
                  Keep playing
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
}

/** A new captain code after a captain came off or stepped down (decision 0048 D-N03): shown this once, with a copy button. */
function NewCaptainCode({ code, said, kept, onClose }: { code: string; said: string; kept: boolean; onClose: () => void }) {
  return (
    <section className="card stack" role="status" aria-label="New captain code">
      <h2 className="lg-sub">New captain code</h2>
      <p className="small">{said}</p>
      <p className="lg-key" aria-label="The team's new captain code">
        {code}
      </p>
      <p className="small muted">{kept ? CARRY_WORDS.codeKept : CARRY_WORDS.codeNotKept}</p>
      <div className="btn-row">
        <CopyButton text={code} label="Copy the new captain code" />
        <button type="button" className="btn small primary" onClick={onClose}>
          Done
        </button>
      </div>
    </section>
  );
}

function Matches({ league, season, teamId, saved, onSaved }: { league: PublicLeague; season: LeagueSeason; teamId: string; saved: SavedTeam | null; onSaved?: () => void }) {
  const played = season.status === "running" || season.status === "playoffs" || season.status === "done";
  const views = useSeasonViews(league.id, played ? season.id : null);
  if (!played) return <p className="small muted">The schedule comes out when the operator starts the season.</p>;
  const mine = views.schedule?.ok ? teamFixtures(views.schedule.data.fixtures, teamId) : [];
  return (
    <>
      <section className="card stack" aria-label="Your matches">
        <h2 className="lg-sub">Your matches</h2>
        {views.schedule === undefined ? (
          <p className="muted">Loading the schedule…</p>
        ) : !views.schedule.ok ? (
          <Problem text={views.schedule.error.message} />
        ) : mine.length === 0 ? (
          <p className="empty">No matches yet.</p>
        ) : (
          <ul className="lg-fixtures">
            {mine.map((f) => (
              <li key={f.id} className="stack lg-fixture-row">
                <MatchLine f={f} teamId={teamId} />
                {saved?.captainCode && f.away && <ResultTools league={league} season={season} f={f} saved={saved} onDone={views.reload} onSaved={onSaved} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      {views.standings?.ok && (
        <section className="stack" aria-label="Standings">
          <h2 className="lg-sub">Standings</h2>
          <StandingsTables view={{ ...views.standings.data, divisions: views.standings.data.divisions.filter((d) => d.rows.some((r) => r.teamId === teamId)) }} highlight={teamId} />
        </section>
      )}
    </>
  );
}

function MatchLine({ f, teamId }: { f: Fixture; teamId: string }) {
  const side = sideOf(f, teamId);
  const other = side === "home" ? f.away : f.home;
  return (
    <span className="lg-fixture">
      <span className="small muted">
        {f.stage === "playoff" ? "Playoff" : `Week ${f.week}`} · {dayLabel(f.playDate)}
      </span>
      <span className="lg-teams">{other ? `${side === "home" ? "Home v" : "Away at"} ${other.name}` : "Bye"}</span>
      {f.result && <strong className="lg-score">{scoreLabel(f)}</strong>}
      {f.result ? (
        <span className={`lg-tag ${f.result.state === "disputed" ? "warn" : f.result.state === "confirmed" ? "ok" : ""}`}>{f.status === "forfeit" ? "Forfeit" : RESULT_WORDS[f.result.state]}</span>
      ) : (
        f.status !== "scheduled" && <span className="lg-tag">{f.status === "postponed" ? "Postponed" : f.status === "cancelled" ? "Cancelled" : ""}</span>
      )}
    </span>
  );
}

function ResultTools({ league, season, f, saved, onDone, onSaved }: { league: PublicLeague; season: LeagueSeason; f: Fixture; saved: SavedTeam; onDone: () => Promise<void>; onSaved?: () => void }) {
  const [entering, setEntering] = useState(false);
  const [home, setHome] = useState("");
  const [away, setAway] = useState("");
  const [rev, setRev] = useState<number | undefined>(undefined);
  const [error, setError] = useState("");
  const path = fixturePath(league.id, season.id, f.id);
  const key = saved.captainCode as string;
  const live = f.stage === "regular" ? season.status === "running" || season.status === "playoffs" : season.status === "playoffs";
  if (!live || f.status === "cancelled" || f.status === "forfeit") return null;
  const enteredHere = enteredByTeam(f, saved.teamId);

  const send = async (sub: string, body?: unknown) => {
    setError("");
    let r = await leagueCall<ResultReply>("POST", `${path}${sub}`, { key, body });
    // Entering a disputed result again needs the stored result's rev, which the
    // public schedule doesn't carry. The server answers stale only while the
    // result is still disputed, so the first refusal hands the rev over: send
    // once more with it rather than make the captain tap twice.
    if (!r.ok && r.error.code === "stale" && r.error.rev !== undefined && sub === "/result" && f.result?.state === "disputed") {
      setRev(r.error.rev);
      r = await leagueCall<ResultReply>("POST", `${path}${sub}`, { key, body: { ...(body as object), rev: r.error.rev } });
    }
    if (!r.ok) {
      if (r.error.code === "stale" && r.error.rev !== undefined) setRev(r.error.rev);
      setError(r.error.message);
      return false;
    }
    await onDone();
    return true;
  };

  if (entering)
    return (
      <form
        className="lg-score-inputs"
        aria-label={`Result, ${f.home.name} v ${f.away?.name}`}
        onSubmit={async (e) => {
          e.preventDefault();
          const s = scoreBody(home, away, season.gamesPerMatch);
          if (!s.ok) return setError(s.message);
          if (await send("/result", { homeGames: s.homeGames, awayGames: s.awayGames, ...(rev !== undefined ? { rev } : {}) })) {
            setRev(undefined);
            onSaved?.();
            setEntering(false);
          }
        }}
      >
        <label className="field">
          <span>{f.home.name}</span>
          <input inputMode="numeric" value={home} onChange={(e) => setHome(e.target.value)} />
        </label>
        <label className="field">
          <span>{f.away?.name}</span>
          <input inputMode="numeric" value={away} onChange={(e) => setAway(e.target.value)} />
        </label>
        <button type="submit" className="btn small primary">
          Send result
        </button>
        <button type="button" className="btn small" onClick={() => setEntering(false)}>
          Cancel
        </button>
        <span className="field-error" role="alert">
          {error}
        </span>
      </form>
    );

  return (
    <span className="stack" style={{ gap: 6 }}>
      <span className="btn-row">
        {(!f.result || f.result.state === "disputed") && (
          <button type="button" className="btn small" onClick={() => setEntering(true)}>
            {f.result ? "Enter the result again" : "Enter result"}
          </button>
        )}
        {f.result?.state === "entered" && !enteredHere && (
          <>
            <button type="button" className="btn small primary" onClick={() => send("/result/confirm")}>
              Confirm {scoreLabel(f)}
            </button>
            <button type="button" className="btn small danger" onClick={() => send("/result/dispute")}>
              Dispute
            </button>
          </>
        )}
      </span>
      {f.result?.state === "entered" && enteredHere && <span className="small muted">Waiting for the other captain. It counts once they confirm, or after 48 hours with no dispute.</span>}
      {f.result?.state === "disputed" && <span className="small muted">Disputed. Agree the score with the other captain and enter it again, or ask the operator to settle it.</span>}
      <span className="field-error" role="alert">
        {error}
      </span>
    </span>
  );
}

function LeaveTeam({ path, code, started, onLeft }: { path: string; code: string; started: boolean; onLeft: () => void }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  // A captain leaving gives the team a new captain code (decision 0048 D-N03) that this device
  // never sees: the page says so until Done, and the captains who stay get it from the operator.
  const [codeChanged, setCodeChanged] = useState(false);
  if (codeChanged)
    return (
      <section className="card stack" role="status" aria-label="You left the team">
        <p className="small">{CARRY_WORDS.captainLeft}</p>
        <div className="btn-row">
          <button type="button" className="btn small primary" onClick={onLeft}>
            Done
          </button>
        </div>
      </section>
    );
  return (
    <section className="card stack" aria-label="Leave the team">
      {!asking ? (
        <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
          Leave the team
        </button>
      ) : (
        <div className="stack" role="group" aria-label="Leave the team?">
          <p className="small">{started ? "You'll be marked as left. Games you played stay in the results." : "You'll come off the roster."}</p>
          <div className="btn-row">
            <button
              type="button"
              className="btn small danger"
              onClick={async () => {
                const r = await leagueCall<{ left: true; captainCodeChanged?: true }>("DELETE", path, { key: code });
                if (!r.ok) return setError(r.error.message);
                if (r.data.captainCodeChanged === true) setCodeChanged(true);
                else onLeft();
              }}
            >
              Leave the team
            </button>
            <button type="button" className="btn small" onClick={() => setAsking(false)}>
              Stay
            </button>
          </div>
        </div>
      )}
      <Problem text={error} />
    </section>
  );
}

/** Start next season brought this team back (decision 0048): the same captain code opens it, so this device keeps it for the new team too. */
export function NextSeasonTeam({ saved, later }: { saved: SavedTeam; later: LaterTeam }) {
  const next = carriedTeam(saved, later);
  if (!next) return null;
  return (
    <section className="card stack" aria-label="Your team next season">
      <h2 className="lg-sub">You&apos;re back for {later.seasonName}</h2>
      <p className="small">
        {later.teamName} is on the list for {later.seasonName} ({STATUS_WORDS[later.seasonStatus]}). You run it with the same captain code. Make a new join link there for anyone new.
      </p>
      <div className="btn-row">
        <Link href={teamPagePath(next.leagueId, next.seasonId, next.teamId)} className="btn small primary" onClick={() => saveTeam(deviceStore(), next)}>
          Open {later.seasonName}
        </Link>
      </div>
    </section>
  );
}
