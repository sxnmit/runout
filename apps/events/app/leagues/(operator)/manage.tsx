"use client";

// Running a league (docs/specs/leagues.md, L7): the operator's screen. Every
// change carries the league's operator key (D-B05), kept on this device when
// the league was made or pasted in here. The server checks every rule; this
// screen shows its answers in its own words.

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { errorsOf, fixturePath, leagueCall, leaguePath, seasonPath, teamPath, type LeagueResult } from "@/lib/leagues/api";
import { deviceStore, forgetLeague, leagueKeyOf, readSaved, saveLeague, type Saved } from "@/lib/leagues/saved";
import type { Division, Fixture, LeagueSeason, NewTeamReply, PublicLeague } from "@/lib/leagues/types";
import {
  GAME_TYPES,
  LIMITS,
  PLAYOFF_SIZES,
  STATUS_WORDS,
  WEEKDAYS,
  dayLabel,
  emptySeasonForm,
  localToday,
  openDates,
  scoreBody,
  seasonActions,
  seasonBody,
  seasonForm,
  type SeasonAction,
  type SeasonForm,
} from "@/lib/leagues/view";
import { MadeTeam, NewTeamForm } from "../new-team";
import { HallPicker } from "./hall-picker";
import { NewCaptainCodes, NextSeason } from "./next-season";
import type { NewCaptainCode } from "@/lib/leagues/next-season";
import { CARRY_WORDS, carryFromRefusal } from "@runout/domain/league-carry";
import { Bracket, CopyButton, LeagueFrame, Problem, ScheduleList, StandingsTables, useLeagueRead, useSeasonViews } from "../shared";

type Act = (method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown, done?: string) => Promise<LeagueResult<unknown>>;

const ACTION_LABELS: Record<SeasonAction, string> = {
  edit: "Edit settings",
  open: "Open for teams",
  draft: "Back to setup",
  start: "Start the season",
  playoffs: "Seed the playoffs",
  "next-round": "Next playoff round",
  finish: "Finish the season",
  cancel: "Cancel the season",
  delete: "Delete the season",
};

const ACTION_DONE: Record<SeasonAction, string> = {
  edit: "",
  open: "The season is taking teams. Captains can make teams on the league page.",
  draft: "The season is back in setup.",
  start: "The season has started. Teams are locked and the schedule is made.",
  playoffs: "Playoffs are seeded from the standings.",
  "next-round": "The next playoff round is set.",
  finish: "The season is finished. Results are frozen; you can still correct one.",
  cancel: "The season is cancelled.",
  delete: "The season is deleted.",
};

const CONFIRM: Partial<Record<SeasonAction, string>> = {
  start: "Starting locks the teams and makes the schedule. Teams can't join after this.",
  finish: "Finishing freezes results. Only you can correct one after this.",
  cancel: "Cancelling ends the season for every team. This can't be undone.",
  delete: "Deleting removes the season, its divisions and its teams. This can't be undone.",
};

export default function ManageLeague({ leagueId }: { leagueId: string }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Saved>({ leagues: [], teams: [] });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // The device's saved keys are read once the page is in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(readSaved(deviceStore()));
    setReady(true);
  }, []);
  const key = leagueKeyOf(saved, leagueId);
  const { result, reload } = useLeagueRead<{ league: PublicLeague }>(leaguePath(leagueId));
  const league = result?.ok ? result.data.league : null;
  const [problem, setProblem] = useState<string | null>(null);
  const [wrongKey, setWrongKey] = useState(false);
  const [note, setNote] = useState("");
  // A held key that the server refuses can be dropped, so the key form shows again.
  const dropKey = () => {
    forgetLeague(deviceStore(), leagueId);
    setSaved(readSaved(deviceStore()));
    setProblem(null);
    setWrongKey(false);
  };

  const act: Act = useCallback(
    async (method, path, body, done) => {
      setProblem(null);
      setWrongKey(false);
      setNote("");
      const r = await leagueCall<unknown>(method, path, { key, body });
      if (!r.ok) {
        setProblem(r.error.code === "wrong-key" ? "This phone's operator key isn't this league's. Use a different key." : r.error.message);
        setWrongKey(r.error.code === "wrong-key");
      }
      else if (done) setNote(done);
      await reload();
      return r;
    },
    [key, reload],
  );

  if (result === undefined || !ready) return <LeagueFrame eyebrow="Run your league" title="Loading…">{null}</LeagueFrame>;
  if (!result.ok || !league)
    return (
      <LeagueFrame eyebrow="Run your league" title="League not found">
        <p className="banner warn" role="alert">
          {result.ok ? "No such league." : result.error.message}
        </p>
        <Link href="/leagues" className="btn">
          Back to leagues
        </Link>
      </LeagueFrame>
    );

  if (!key)
    return (
      <LeagueFrame eyebrow="Run your league" title={league.name}>
        <KeyForm
          onKey={(k) => {
            saveLeague(deviceStore(), { id: league.id, name: league.name, key: k });
            setSaved(readSaved(deviceStore()));
          }}
        />
        <Link href={`/leagues/${league.id}`} className="btn">
          See the public league page
        </Link>
      </LeagueFrame>
    );

  return (
    <LeagueFrame eyebrow="Run your league" title={league.name}>
      <div className="btn-row">
        <Link href={`/leagues/${league.id}`} className="btn small">
          Public page
        </Link>
        <CopyButton text={`${typeof window === "undefined" ? "" : window.location.origin}/leagues/${league.id}`} label="Copy public link" />
        <button type="button" className={`btn small${wrongKey ? " primary" : ""}`} onClick={dropKey}>
          Use a different key
        </button>
      </div>
      {league.archived && (
        <p className="banner warn" role="status">
          This league is archived. Bring it back to change anything.
        </p>
      )}
      <p className="small muted" role="status" aria-live="polite">
        {note}
      </p>
      <Problem text={problem} />
      <HallPicker leagueId={league.id} operatorKey={key} archived={league.archived} />
      <Seasons league={league} act={act} refresh={reload} operatorKey={key} />
      <LeagueSettings
        league={league}
        act={act}
        onDeleted={() => {
          forgetLeague(deviceStore(), league.id);
          router.push("/leagues");
        }}
      />
    </LeagueFrame>
  );
}

function KeyForm({ onKey }: { onKey: (key: string) => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        const k = text.trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return setError("An operator key looks like 8-4-4-4-12 letters and digits.");
        onKey(k.toLowerCase());
      }}
    >
      <p className="small">This phone doesn&apos;t hold this league&apos;s operator key. Paste it to run the league here.</p>
      <label className="field" htmlFor={id}>
        <span>Operator key</span>
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={error ? true : undefined} />
        {error && <span className="field-error">{error}</span>}
      </label>
      <button type="submit" className="btn primary">
        Use this key
      </button>
    </form>
  );
}

function LeagueSettings({ league, act, onDeleted }: { league: PublicLeague; act: Act; onDeleted: () => void }) {
  const id = useId();
  const [name, setName] = useState(league.name);
  const [asking, setAsking] = useState(false);
  return (
    <section className="card stack" aria-label="League settings">
      <h2 className="lg-sub">League</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void act("PATCH", leaguePath(league.id), { name: name.trim() }, "League renamed.");
        }}
      >
        <label className="field" htmlFor={id}>
          <span>Name</span>
          <input id={id} value={name} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="btn-row">
          <button type="submit" className="btn small" disabled={!name.trim() || name.trim() === league.name}>
            Rename
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => act("PATCH", leaguePath(league.id), { archived: !league.archived }, league.archived ? "League brought back." : "League archived.")}
          >
            {league.archived ? "Bring it back" : "Archive"}
          </button>
          <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
            Delete league
          </button>
        </div>
      </form>
      {asking && (
        <div className="stack" role="group" aria-label="Delete the league?">
          <p className="small">Delete {league.name}? Only a league whose seasons never started can be deleted; otherwise archive it.</p>
          <div className="btn-row">
            <button
              type="button"
              className="btn small danger"
              onClick={async () => {
                const r = await act("DELETE", leaguePath(league.id));
                if (r.ok) onDeleted();
                else setAsking(false);
              }}
            >
              Delete league
            </button>
            <button type="button" className="btn small" onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Seasons({ league, act, refresh, operatorKey }: { league: PublicLeague; act: Act; refresh: () => Promise<void>; operatorKey: string }) {
  const live = league.seasons.filter((s) => s.status !== "cancelled");
  const [picked, setPicked] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [codes, setCodes] = useState<NewCaptainCode[]>([]);
  const [adding, setAdding] = useState(false);
  const season = league.seasons.find((s) => s.id === picked) ?? live.at(-1) ?? league.seasons.at(-1) ?? null;
  return (
    <section className="stack" aria-label="Seasons">
      <div className="lg-row">
        <h2 className="lg-sub">Seasons</h2>
        {!adding && (
          <button type="button" className="btn small primary" onClick={() => setAdding(true)}>
            New season
          </button>
        )}
      </div>
      {league.seasons.length > 1 && (
        <div className="lg-pills" role="group" aria-label="Pick a season">
          {league.seasons.map((s) => (
            <button key={s.id} type="button" className="btn small" aria-pressed={s.id === season?.id} onClick={() => setPicked(s.id)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      {adding && (
        <SeasonEditor
          title="New season"
          start={emptySeasonForm(localToday())}
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            const r = await act("POST", `${leaguePath(league.id)}/seasons`, body, "Season made. Add divisions, then open it for teams.");
            if (r.ok) {
              setAdding(false);
              setPicked((r.data as { season: { id: string } }).season.id);
            }
            return r;
          }}
        />
      )}
      {!season && !adding && <p className="empty">No seasons yet. Make one to start taking teams.</p>}
      {said && (
        <p className="banner" role="status">
          {said}
        </p>
      )}
      {codes.length > 0 && <NewCaptainCodes codes={codes} onClose={() => setCodes([])} />}
      {season && (
        <SeasonPanel
          key={season.id}
          leagueId={league.id}
          season={season}
          act={act}
          refresh={refresh}
          operatorKey={operatorKey}
          next={
            !league.archived && carryFromRefusal(season.status) === null
              ? {
                  operatorKey,
                  onMade: async (id, text, made) => {
                    // The codes first: they are shown once, so a failed reload must not lose them.
                    setCodes(made);
                    setSaid(text);
                    await refresh();
                    setPicked(id);
                  },
                }
              : null
          }
        />
      )}
    </section>
  );
}

function SeasonEditor({ title, start, onSave, onCancel }: { title: string; start: SeasonForm; onSave: (body: unknown) => Promise<LeagueResult<unknown>>; onCancel: () => void }) {
  const [f, setF] = useState<SeasonForm>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const id = useId();
  const set = (k: keyof SeasonForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const num = (k: keyof SeasonForm, label: string) => (
    <label className="field" htmlFor={`${id}-${k}`}>
      <span>{label}</span>
      <input id={`${id}-${k}`} inputMode="numeric" value={f[k]} onChange={set(k)} aria-invalid={errors[k] ? true : undefined} />
      {errors[k] && <span className="field-error">{errors[k]}</span>}
    </label>
  );
  return (
    <form
      className="card stack"
      aria-label={title}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const b = seasonBody(f);
        if (!b.ok) return setErrors(b.fields);
        const r = await onSave(b.body);
        setErrors(errorsOf(r));
      }}
    >
      <h3 className="lg-sub">{title}</h3>
      <label className="field" htmlFor={`${id}-name`}>
        <span>Season name</span>
        <input id={`${id}-name`} value={f.name} maxLength={LIMITS.nameMax} onChange={set("name")} placeholder="Winter 2027" aria-invalid={errors.name ? true : undefined} />
        {errors.name && <span className="field-error">{errors.name}</span>}
      </label>
      <div className="lg-grid">
        <label className="field" htmlFor={`${id}-game`}>
          <span>Game</span>
          <select id={`${id}-game`} value={f.gameType} onChange={set("gameType")}>
            {GAME_TYPES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor={`${id}-day`}>
          <span>League night</span>
          <select id={`${id}-day`} value={f.weekday} onChange={set("weekday")}>
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={String(i)}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor={`${id}-start`}>
          <span>First night on or after</span>
          <input id={`${id}-start`} type="date" value={f.startsOn} onChange={set("startsOn")} aria-invalid={errors.startsOn ? true : undefined} />
          {errors.startsOn && <span className="field-error">{errors.startsOn}</span>}
        </label>
        {num("gamesPerMatch", "Games per match")}
        {num("rounds", "Times each pair meets")}
        {num("rosterMin", "Fewest players")}
        {num("rosterMax", "Most players")}
        <label className="field" htmlFor={`${id}-po`}>
          <span>Playoff teams per division</span>
          <select id={`${id}-po`} value={f.playoffTeams} onChange={set("playoffTeams")}>
            {PLAYOFF_SIZES.map((n) => (
              <option key={n} value={String(n)}>
                {n === 0 ? "No playoffs" : n}
              </option>
            ))}
          </select>
        </label>
        {num("pointsWin", "Points for a win")}
        {num("pointsTie", "Points for a tie")}
        {num("pointsLoss", "Points for a loss")}
      </div>
      <label className="field" htmlFor={`${id}-skip`}>
        <span>Nights off (holidays)</span>
        <input id={`${id}-skip`} value={f.skipDates} onChange={set("skipDates")} placeholder="2027-02-16, 2027-04-06" aria-invalid={errors.skipDates ? true : undefined} />
        {errors.skipDates && <span className="field-error">{errors.skipDates}</span>}
      </label>
      <Problem text={errors[""]} />
      <div className="btn-row">
        <button type="submit" className="btn primary">
          Save season
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type NextProps = { operatorKey: string; onMade: (seasonId: string, said: string, codes: NewCaptainCode[]) => Promise<void> } | null;

function SeasonPanel({ leagueId, season, act, refresh, operatorKey, next }: { leagueId: string; season: LeagueSeason; act: Act; refresh: () => Promise<void>; operatorKey: string; next: NextProps }) {
  const base = seasonPath(leagueId, season.id);
  const [editing, setEditing] = useState(false);
  const [nexting, setNexting] = useState(false);
  const [asking, setAsking] = useState<SeasonAction | null>(null);
  const played = season.status === "running" || season.status === "playoffs" || season.status === "done";
  const views = useSeasonViews(leagueId, played ? season.id : null);
  const actRe: Act = useCallback(
    async (...a) => {
      const r = await act(...a);
      if (played) await views.reload();
      return r;
    },
    [act, played, views],
  );

  const run = async (a: SeasonAction) => {
    setAsking(null);
    switch (a) {
      case "edit":
        return setEditing(true);
      case "open":
      case "draft":
        return act("POST", `${base}/status`, { status: a }, ACTION_DONE[a]);
      case "cancel":
        return act("POST", `${base}/status`, { status: "cancelled" }, ACTION_DONE[a]);
      case "start":
        return actRe("POST", `${base}/start`, undefined, ACTION_DONE[a]);
      case "playoffs":
        return actRe("POST", `${base}/playoffs`, undefined, ACTION_DONE[a]);
      case "next-round":
        return actRe("POST", `${base}/playoffs/next`, undefined, ACTION_DONE[a]);
      case "finish":
        return actRe("POST", `${base}/finish`, undefined, ACTION_DONE[a]);
      case "delete":
        return act("DELETE", base, undefined, ACTION_DONE[a]);
    }
  };

  return (
    <div className="stack">
      <section className="card stack" aria-label={`Season ${season.name}`}>
        <div className="lg-row">
          <h3 className="lg-sub">{season.name}</h3>
          <span className="lg-tag">{STATUS_WORDS[season.status]}</span>
        </div>
        <p className="small muted">
          {season.gameType} · {WEEKDAYS[season.weekday]}s from {dayLabel(season.startsOn)} · {season.gamesPerMatch} games a match · {season.rosterMin} to {season.rosterMax} players a team ·{" "}
          {season.playoffTeams ? `top ${season.playoffTeams} to playoffs` : "no playoffs"}
        </p>
        {editing ? (
          <SeasonEditor
            title="Season settings"
            start={seasonForm(season)}
            onCancel={() => setEditing(false)}
            onSave={async (body) => {
              const r = await act("PATCH", base, body, "Season settings saved.");
              if (r.ok) setEditing(false);
              return r;
            }}
          />
        ) : (
          <div className="btn-row">
            {seasonActions(season).map((a) => (
              <button
                key={a}
                type="button"
                className={`btn small${a === "cancel" || a === "delete" ? " danger" : a === "start" || a === "open" ? " primary" : ""}`}
                onClick={() => (CONFIRM[a] ? setAsking(a) : void run(a))}
              >
                {ACTION_LABELS[a]}
              </button>
            ))}
            {next && !nexting && (
              <button type="button" className="btn small primary" onClick={() => setNexting(true)}>
                {CARRY_WORDS.title}
              </button>
            )}
          </div>
        )}
        {asking && (
          <div className="stack" role="group" aria-label={`${ACTION_LABELS[asking]}?`}>
            <p className="small">{CONFIRM[asking]}</p>
            <div className="btn-row">
              <button type="button" className={`btn small ${asking === "cancel" || asking === "delete" ? "danger" : "primary"}`} onClick={() => void run(asking)}>
                {ACTION_LABELS[asking]}
              </button>
              <button type="button" className="btn small" onClick={() => setAsking(null)}>
                Not now
              </button>
            </div>
          </div>
        )}
      </section>
      {next && nexting && <NextSeason leagueId={leagueId} seasonId={season.id} operatorKey={next.operatorKey} onCancel={() => setNexting(false)} onMade={(id, text, made) => void next.onMade(id, text, made)} />}
      <Divisions leagueId={leagueId} season={season} act={act} />
      <Teams leagueId={leagueId} season={season} act={act} refresh={refresh} operatorKey={operatorKey} />
      {played && (
        <>
          <section className="stack" aria-label="Schedule and results">
            <div className="lg-row">
              <h2 className="lg-sub">Schedule and results</h2>
              {season.status === "running" && (
                <button type="button" className="btn small" onClick={() => actRe("POST", `${base}/schedule`, {}, "The schedule was made again.")}>
                  Make the schedule again
                </button>
              )}
            </div>
            {views.schedule === undefined ? (
              <p className="muted">Loading the schedule…</p>
            ) : !views.schedule.ok ? (
              <Problem text={views.schedule.error.message} />
            ) : (
              <ScheduleList
                fixtures={views.schedule.data.fixtures}
                divisions={views.schedule.data.divisions}
                nightActions={(date) =>
                  season.status !== "done" && openDates(views.schedule?.ok ? views.schedule.data.fixtures : []).includes(date) ? <NightTools base={base} date={date} act={actRe} /> : null
                }
                actions={(f) => (f.away ? <FixtureTools leagueId={leagueId} season={season} f={f} act={actRe} /> : null)}
              />
            )}
          </section>
          <section className="stack" aria-label="Standings">
            <h2 className="lg-sub">Standings</h2>
            {views.standings?.ok ? <StandingsTables view={views.standings.data} /> : <Problem text={views.standings?.ok === false ? views.standings.error.message : null} />}
          </section>
          {(season.status === "playoffs" || season.status === "done") && views.playoffs?.ok && (
            <section className="stack" aria-label="Playoffs">
              <h2 className="lg-sub">Playoffs</h2>
              <Bracket view={views.playoffs.data} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Divisions({ leagueId, season, act }: { leagueId: string; season: LeagueSeason; act: Act }) {
  const base = `${seasonPath(leagueId, season.id)}/divisions`;
  const id = useId();
  const [name, setName] = useState("");
  const settingUp = season.status === "draft" || season.status === "open";
  return (
    <section className="card stack" aria-label="Divisions">
      <h3 className="lg-sub">Divisions</h3>
      {season.divisions.length === 0 && <p className="empty">No divisions yet. A season needs at least one before teams can join.</p>}
      <ul className="lg-plain">
        {season.divisions.map((d) => (
          <DivisionRow key={d.id} d={d} path={`${base}/${encodeURIComponent(d.id)}`} act={act} editable={settingUp} />
        ))}
      </ul>
      {settingUp && (
        <form
          className="lg-score-inputs"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await act("POST", base, { name: name.trim(), sort: season.divisions.length }, "Division added.");
            if (r.ok) setName("");
          }}
        >
          <label className="field" htmlFor={id} style={{ flex: 1, minWidth: 160 }}>
            <span>New division</span>
            <input id={id} value={name} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} placeholder="Division A" />
          </label>
          <button type="submit" className="btn small" disabled={!name.trim()}>
            Add division
          </button>
        </form>
      )}
    </section>
  );
}

function DivisionRow({ d, path, act, editable }: { d: Division; path: string; act: Act; editable: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(d.name);
  if (renaming)
    return (
      <li>
        <form
          className="lg-score-inputs"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await act("PATCH", path, { name: name.trim() }, "Division renamed.");
            if (r.ok) setRenaming(false);
          }}
        >
          <label className="field" style={{ flex: 1, minWidth: 160 }}>
            <span>Division name</span>
            <input value={name} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="btn small">
            Save
          </button>
          <button type="button" className="btn small" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        </form>
      </li>
    );
  return (
    <li className="lg-row">
      <span>
        {d.name} <span className="small muted">· {d.teams === 1 ? "1 team" : `${d.teams} teams`}</span>
      </span>
      {editable && (
        <span className="btn-row">
          <button type="button" className="btn small" onClick={() => setRenaming(true)}>
            Rename
          </button>
          {d.teams === 0 && (
            <button type="button" className="btn small danger" onClick={() => act("DELETE", path, undefined, "Division deleted.")}>
              Delete
            </button>
          )}
        </span>
      )}
    </li>
  );
}

function Teams({ leagueId, season, act, refresh, operatorKey }: { leagueId: string; season: LeagueSeason; act: Act; refresh: () => Promise<void>; operatorKey: string }) {
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<NewTeamReply | null>(null);
  // New captain code (decision 0048 D-N03): the code is shown on its team's row this once and kept
  // nowhere. Nothing on the list changes, so the league isn't read again (a failed read would take
  // the code off the screen).
  const [fresh, setFresh] = useState<{ teamId: string; name: string; code: string } | null>(null);
  const [codeProblem, setCodeProblem] = useState<{ teamId: string; text: string } | null>(null);
  const newCode = async (t: { id: string; name: string }) => {
    setFresh(null);
    setCodeProblem(null);
    const r = await leagueCall<{ captainCode?: unknown }>("POST", `${teamPath(leagueId, season.id, t.id)}/captain-code`, { key: operatorKey });
    const code = r.ok ? r.data.captainCode : null;
    if (r.ok && typeof code === "string" && code) setFresh({ teamId: t.id, name: t.name, code });
    else setCodeProblem({ teamId: t.id, text: r.ok ? "The server didn't send a new code. Try again." : r.error.code === "wrong-key" ? "This device's operator key isn't this league's." : r.error.message });
  };
  const byDivision = useMemo(() => season.divisions.map((d) => ({ d, teams: season.teams.filter((t) => t.divisionId === d.id) })), [season]);
  const locked = !(season.status === "draft" || season.status === "open");
  const over = season.status === "done" || season.status === "cancelled";
  return (
    <section className="card stack" aria-label="Teams">
      <div className="lg-row">
        <h3 className="lg-sub">Teams</h3>
        {season.status === "open" && !adding && season.divisions.length > 0 && (
          <button type="button" className="btn small" onClick={() => setAdding(true)}>
            Add a team for a captain
          </button>
        )}
      </div>
      {season.status === "open" && <p className="small muted">Captains can also make their own team from the public league page.</p>}
      {adding && (
        <NewTeamForm
          leagueId={leagueId}
          season={season}
          onCancel={() => setAdding(false)}
          onMade={async (reply) => {
            setAdding(false);
            setMade(reply);
            await refresh();
          }}
        />
      )}
      {made && <MadeTeam reply={made} leagueId={leagueId} onClose={() => setMade(null)} />}
      {season.teams.length === 0 && <p className="empty">No teams yet.</p>}
      {byDivision.map(({ d, teams }) =>
        teams.length === 0 ? null : (
          <div key={d.id} className="stack">
            <span className="small muted">{d.name}</span>
            <ul className="lg-plain">
              {teams.map((t) => (
                <li key={t.id} className="stack" style={{ gap: 6 }}>
                  <div className="lg-row">
                    <span>
                      {t.name} <span className="small muted">· {t.players === 1 ? "1 player" : `${t.players} players`}</span>
                      {t.withdrawn && <span className="lg-tag warn"> Withdrawn</span>}
                    </span>
                    {!t.withdrawn && !over && (
                      <span className="btn-row">
                        {!locked && season.divisions.length > 1 && (
                          <select
                            aria-label={`Move ${t.name} to a division`}
                            value={t.divisionId}
                            onChange={(e) => act("PATCH", teamPath(leagueId, season.id, t.id), { divisionId: e.target.value }, `${t.name} moved.`)}
                          >
                            {season.divisions.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <NewCodeButton name={t.name} onGo={() => newCode(t)} />
                        <WithdrawButton name={t.name} locked={locked} onGo={() => act("DELETE", teamPath(leagueId, season.id, t.id), undefined, `${t.name} withdrawn.`)} />
                      </span>
                    )}
                  </div>
                  {fresh?.teamId === t.id && (
                    <section className="card stack" role="status" aria-label={`New captain code for ${t.name}`}>
                      <p className="small">{CARRY_WORDS.operatorShown(fresh.name)}</p>
                      <p className="lg-key" aria-label={`${fresh.name}'s new captain code`}>
                        {fresh.code}
                      </p>
                      <div className="btn-row">
                        <CopyButton text={fresh.code} label={`Copy ${fresh.name}'s captain code`} />
                        <button type="button" className="btn small primary" onClick={() => setFresh(null)}>
                          Done
                        </button>
                      </div>
                    </section>
                  )}
                  {codeProblem?.teamId === t.id && <Problem text={codeProblem.text} />}
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
    </section>
  );
}

/** New captain code: asks once (the old code stops for every captain), then the operator's step. */
function NewCodeButton({ name, onGo }: { name: string; onGo: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking)
    return (
      <button type="button" className="btn small" onClick={() => setAsking(true)}>
        New captain code
      </button>
    );
  return (
    <span className="stack" role="group" aria-label={`New captain code for ${name}?`}>
      <span className="small">{CARRY_WORDS.operatorAsk(name)}</span>
      <span className="btn-row">
        <button
          type="button"
          className="btn small primary"
          disabled={busy}
          aria-busy={busy}
          onClick={async () => {
            setBusy(true);
            await onGo();
            setBusy(false);
            setAsking(false);
          }}
        >
          Make a new code
        </button>
        <button type="button" className="btn small" disabled={busy} onClick={() => setAsking(false)}>
          Keep the code
        </button>
      </span>
    </span>
  );
}

function WithdrawButton({ name, locked, onGo }: { name: string; locked: boolean; onGo: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="btn small danger" onClick={() => setAsking(true)}>
        {locked ? "Withdraw" : "Remove"}
      </button>
    );
  return (
    <span className="stack" role="group" aria-label={`Withdraw ${name}?`}>
      <span className="small">{locked ? `${name}'s matches left to play become forfeits.` : `${name} and its roster are removed.`}</span>
      <span className="btn-row">
        <button type="button" className="btn small danger" onClick={onGo}>
          {locked ? `Withdraw ${name}` : `Remove ${name}`}
        </button>
        <button type="button" className="btn small" onClick={() => setAsking(false)}>
          Keep
        </button>
      </span>
    </span>
  );
}

function NightTools({ base, date, act }: { base: string; date: string; act: Act }) {
  const [moving, setMoving] = useState(false);
  const [to, setTo] = useState(date);
  if (!moving)
    return (
      <button type="button" className="btn small" onClick={() => setMoving(true)}>
        Move this night
      </button>
    );
  return (
    <span className="lg-score-inputs" role="group" aria-label={`Move the night of ${dayLabel(date)}`}>
      <label className="field">
        <span>New date</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      <button type="button" className="btn small primary" disabled={!to || to === date} onClick={() => act("POST", `${base}/nights`, { date, to }, `The night of ${dayLabel(date)} moved to ${dayLabel(to)}.`).then(() => setMoving(false))}>
        Move
      </button>
      <button type="button" className="btn small" onClick={() => act("POST", `${base}/nights`, { date }, `The night of ${dayLabel(date)} is postponed.`).then(() => setMoving(false))}>
        Postpone, date to come
      </button>
      <button type="button" className="btn small" onClick={() => setMoving(false)}>
        Cancel
      </button>
    </span>
  );
}

function FixtureTools({ leagueId, season, f, act }: { leagueId: string; season: LeagueSeason; f: Fixture; act: Act }) {
  const [mode, setMode] = useState<null | "result" | "date" | "forfeit">(null);
  const [home, setHome] = useState(f.result ? String(f.result.homeGames) : "");
  const [away, setAway] = useState(f.result ? String(f.result.awayGames) : "");
  const [date, setDate] = useState(f.playDate);
  const [error, setError] = useState("");
  const path = fixturePath(leagueId, season.id, f.id);
  const settled = f.result !== null || f.status === "played" || f.status === "forfeit";
  const inPlay = season.status === "running" || season.status === "playoffs";
  const label = `${f.home.name} v ${f.away?.name ?? ""}`;

  if (mode === "result")
    return (
      <form
        className="lg-score-inputs"
        aria-label={`Result, ${label}`}
        onSubmit={async (e) => {
          e.preventDefault();
          const s = scoreBody(home, away, season.gamesPerMatch);
          if (!s.ok) return setError(s.message);
          const r = await act("POST", `${path}/result`, { homeGames: s.homeGames, awayGames: s.awayGames }, f.result ? "Result corrected." : "Result saved and confirmed.");
          if (r.ok) setMode(null);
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
          {f.result ? "Save correction" : "Save result"}
        </button>
        <button type="button" className="btn small" onClick={() => setMode(null)}>
          Cancel
        </button>
        {error && <span className="field-error">{error}</span>}
      </form>
    );
  if (mode === "date")
    return (
      <span className="lg-score-inputs" role="group" aria-label={`New date, ${label}`}>
        <label className="field">
          <span>New date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button type="button" className="btn small primary" onClick={() => act("PATCH", path, { playDate: date, status: "scheduled" }, `${label} moved to ${dayLabel(date)}.`).then(() => setMode(null))}>
          Move
        </button>
        <button type="button" className="btn small" onClick={() => setMode(null)}>
          Cancel
        </button>
      </span>
    );
  if (mode === "forfeit")
    return (
      <span className="stack" role="group" aria-label={`Forfeit, ${label}`}>
        <span className="small">Which team forfeits? The other wins every game. You can correct it later.</span>
        <span className="btn-row">
          <button type="button" className="btn small danger" onClick={() => act("POST", `${path}/forfeit`, { winner: "away" }, `${f.home.name} forfeits.`).then(() => setMode(null))}>
            {f.home.name} forfeits
          </button>
          <button type="button" className="btn small danger" onClick={() => act("POST", `${path}/forfeit`, { winner: "home" }, `${f.away?.name} forfeits.`).then(() => setMode(null))}>
            {f.away?.name} forfeits
          </button>
          <button type="button" className="btn small" onClick={() => setMode(null)}>
            Cancel
          </button>
        </span>
      </span>
    );
  return (
    <span className="btn-row">
      {f.result && f.result.state !== "confirmed" && (
        <button type="button" className="btn small primary" onClick={() => act("POST", `${path}/result/confirm`, undefined, "Result confirmed.")}>
          Confirm result
        </button>
      )}
      {(inPlay || settled) && f.status !== "cancelled" && (
        <button type="button" className="btn small" onClick={() => setMode("result")}>
          {f.result ? "Correct result" : "Enter result"}
        </button>
      )}
      {inPlay && !settled && f.status !== "cancelled" && (
        <>
          <button type="button" className="btn small" onClick={() => setMode("date")}>
            New date
          </button>
          {f.status !== "postponed" && (
            <button type="button" className="btn small" onClick={() => act("PATCH", path, { status: "postponed" }, `${label} postponed.`)}>
              Postpone
            </button>
          )}
          <button type="button" className="btn small" onClick={() => setMode("forfeit")}>
            Record a forfeit
          </button>
        </>
      )}
    </span>
  );
}
