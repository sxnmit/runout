"use client";

// Start next season (docs/decisions/0048-next-season.md), on the operator's screen: last
// season's teams and players, all ticked, for the operator to untick who isn't coming back.
// The new season gets last season's settings as they are; only its name, first night and league
// night are asked. Results and standings stay with last season. Nobody is sent anything. The
// server checks every rule again; the picker only says the captain rule before sending.

import { useEffect, useId, useState } from "react";
import {
  CARRY_WORDS,
  emptyPick,
  pickNewCodes,
  pickProblems,
  pickSummary,
  playerIn,
  skipBody,
  suggestedName,
  suggestedStart,
  teamIn,
  togglePlayer,
  toggleTeam,
  type CarryPick,
  type CarryTeam,
} from "@runout/domain/league-carry";
import { errorsOf, leagueCall, seasonPath, type LeagueResult } from "@/lib/leagues/api";
import { newCaptainCodes, type CarryReply, type CarryView, type NewCaptainCode } from "@/lib/leagues/next-season";
import { WEEKDAYS, dayLabel, localToday } from "@/lib/leagues/view";
import { CopyButton, Problem } from "../shared";
import "./next-season.css";

export type NextForm = { name: string; startsOn: string; weekday: string };

/** Reads the picker, then sends the step; `onMade` gets the new season's id and any new captain codes (shown once). */
export function NextSeason({
  leagueId,
  seasonId,
  operatorKey,
  onMade,
  onCancel,
}: {
  leagueId: string;
  seasonId: string;
  operatorKey: string;
  onMade: (seasonId: string, said: string, codes: NewCaptainCode[]) => void;
  onCancel: () => void;
}) {
  const [view, setView] = useState<LeagueResult<CarryView> | undefined>(undefined);
  const [pick, setPick] = useState<CarryPick>(emptyPick);
  const [form, setForm] = useState<NextForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stop = false;
    void leagueCall<CarryView>("GET", `${seasonPath(leagueId, seasonId)}/next`, { key: operatorKey }).then((r) => {
      if (stop) return;
      setView(r);
      if (r.ok) setForm({ name: suggestedName(r.data.from.name), startsOn: suggestedStart(localToday()), weekday: String(r.data.settings.weekday) });
    });
    return () => {
      stop = true;
    };
  }, [leagueId, seasonId, operatorKey]);

  if (view === undefined) return <section className="card stack" aria-label={CARRY_WORDS.title}><p className="muted">Loading last season&apos;s teams…</p></section>;
  if (!view.ok || !form)
    return (
      <section className="card stack" aria-label={CARRY_WORDS.title}>
        <h3 className="lg-sub">{CARRY_WORDS.title}</h3>
        <Problem text={view.ok ? null : view.error.message} />
        <div className="btn-row">
          <button type="button" className="btn small" onClick={onCancel}>
            Close
          </button>
        </div>
      </section>
    );

  return (
    <NextSeasonForm
      view={view.data}
      pick={pick}
      form={form}
      errors={errors}
      busy={busy}
      onPick={setPick}
      onForm={setForm}
      onCancel={onCancel}
      onSend={async () => {
        const weekday = Number(form.weekday);
        setBusy(true);
        const r = await leagueCall<CarryReply>("POST", `${seasonPath(leagueId, seasonId)}/next`, {
          key: operatorKey,
          body: { name: form.name.trim(), startsOn: form.startsOn.trim(), weekday, skipTeams: skipBody(pick, view.data.teams).teams, skipPlayers: skipBody(pick, view.data.teams).players },
        });
        setBusy(false);
        setErrors(errorsOf(r));
        if (r.ok) onMade(r.data.season.id, CARRY_WORDS.done(r.data.teams.length), newCaptainCodes(r.data));
      }}
    />
  );
}

/** The picker itself, with no state of its own (pressed in node tests). */
export function NextSeasonForm(p: {
  view: CarryView;
  pick: CarryPick;
  form: NextForm;
  errors: Record<string, string>;
  busy: boolean;
  onPick: (pick: CarryPick) => void;
  onForm: (form: NextForm) => void;
  onSend: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const { view, pick, form, errors } = p;
  const problems = pickProblems(pick, view.teams);
  const newCodes = pickNewCodes(pick, view.teams);
  const division = (t: CarryTeam) => view.divisions.find((d) => d.id === t.divisionId)?.name ?? "";
  const set = (k: keyof NextForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => p.onForm({ ...form, [k]: e.target.value });
  return (
    <form
      className="card stack ns"
      aria-label={CARRY_WORDS.title}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (problems.length === 0 && !p.busy) void p.onSend();
      }}
    >
      <div className="stack ns-head">
        <h3 className="lg-sub">{CARRY_WORDS.title}</h3>
        <p className="small">{CARRY_WORDS.intro}</p>
        <p className="small muted">From {view.from.name}. {CARRY_WORDS.settingsKept}</p>
      </div>
      <div className="lg-grid">
        <label className="field" htmlFor={`${id}-name`}>
          <span>New season name</span>
          <input id={`${id}-name`} value={form.name} maxLength={80} onChange={set("name")} aria-invalid={errors.name ? true : undefined} />
          {errors.name && <span className="field-error">{errors.name}</span>}
        </label>
        <label className="field" htmlFor={`${id}-start`}>
          <span>First night on or after</span>
          <input id={`${id}-start`} type="date" value={form.startsOn} onChange={set("startsOn")} />
        </label>
        <label className="field" htmlFor={`${id}-day`}>
          <span>League night</span>
          <select id={`${id}-day`} value={form.weekday} onChange={set("weekday")}>
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={String(i)}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      {form.startsOn && <p className="small muted">First league night: the first {WEEKDAYS[Number(form.weekday)]} on or after {dayLabel(form.startsOn)}.</p>}

      <fieldset className="stack ns-teams">
        <legend className="lg-sub">Who comes back</legend>
        {view.teams.length === 0 && <p className="empty">{CARRY_WORDS.noTeams}</p>}
        {view.teams.map((t) => {
          const coming = teamIn(pick, t);
          const problem = problems.find((x) => x.teamId === t.id)?.message;
          const newCode = newCodes.find((x) => x.teamId === t.id)?.message;
          return (
            <div key={t.id} className={`ns-team${coming ? "" : " ns-out"}`} role="group" aria-label={t.name}>
              <label className="check ns-team-head">
                <input type="checkbox" checked={coming} disabled={t.withdrawn || p.busy} onChange={() => p.onPick(toggleTeam(pick, t))} />
                <span className="ns-team-name">{t.name}</span>
                <span className="lg-tag">{division(t)}</span>
              </label>
              {t.withdrawn ? (
                <p className="small muted ns-why">{CARRY_WORDS.withdrawn}</p>
              ) : (
                <ul className="lg-plain ns-players">
                  {t.players.map((pl) => (
                    <li key={pl.id}>
                      <label className={`check ns-player${pl.onRecord ? "" : " ns-gone"}`}>
                        <input type="checkbox" checked={playerIn(pick, t, pl)} disabled={!coming || !pl.onRecord || p.busy} onChange={() => p.onPick(togglePlayer(pick, t, pl))} />
                        <span className="ns-player-name">{pl.name}</span>
                        {pl.role === "captain" && <span className="lg-tag ok">Captain</span>}
                        {!pl.onRecord && <span className="lg-tag">{CARRY_WORDS.offRecord}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {problem && (
                <p className="field-error" role="alert">
                  {problem}
                </p>
              )}
              {newCode && <p className="small ns-code">{newCode}</p>}
            </div>
          );
        })}
      </fieldset>

      <p className="small muted">{CARRY_WORDS.captainsKeep}</p>
      <div className="ns-foot">
        <p className="ns-summary" role="status" aria-live="polite">
          {pickSummary(pick, view.teams)}
          {newCodes.length > 0 && ` ${CARRY_WORDS.newCodes(newCodes.length)}`}
        </p>
        <Problem text={errors[""]} />
        <div className="btn-row">
          <button type="submit" className="btn primary" disabled={problems.length > 0 || p.busy || !form.name.trim()}>
            {p.busy ? "Starting…" : CARRY_WORDS.title}
          </button>
          <button type="button" className="btn" onClick={p.onCancel} disabled={p.busy}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

/** The new captain codes from Start next season, shown this once; nothing keeps them on this device. */
export function NewCaptainCodes({ codes, onClose }: { codes: NewCaptainCode[]; onClose: () => void }) {
  return (
    <section className="card stack" role="status" aria-label="New captain codes">
      <h3 className="lg-sub">New captain codes</h3>
      <p className="small">{CARRY_WORDS.codesShown}</p>
      <ul className="lg-plain stack">
        {codes.map((c) => (
          <li key={c.teamId} className="stack ns-code-row">
            <span className="ns-team-name">{c.name}</span>
            <p className="lg-key" aria-label={`Captain code for ${c.name}`}>
              {c.code}
            </p>
            <div className="btn-row">
              <CopyButton text={c.code} label={`Copy ${c.name}'s captain code`} />
            </div>
          </li>
        ))}
      </ul>
      <div className="btn-row">
        <button type="button" className="btn small primary" onClick={onClose}>
          Done
        </button>
      </div>
    </section>
  );
}
