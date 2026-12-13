"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Sights, formatDate } from "@/components/ui";
import { useHydrated } from "@/lib/hydrated";
import { registerTeam, type TeamSignupInfo, type TeamSignupReply } from "@/lib/signup-api";
import { loadLocal } from "@/lib/store";
import { checkTeamSignup, type TeamSignupInput } from "@runout/domain/team-signup";
import { teamSl, type PublicTeamEvent } from "@runout/domain/teams";

type Signup = { info: TeamSignupInfo | null | undefined; refresh: () => Promise<void> };

/** The public page for a team event: teams so far, and the sign-up form while sign-ups are open. Shows nothing private. */
export default function TeamPublic({ e, signup }: { e: PublicTeamEvent; signup: Signup }) {
  const secured = e.teams.filter((t) => t.secured);
  const pending = e.teams.filter((t) => !t.secured);
  const left = Math.max(0, e.maxTeams - secured.length);
  const requested = signup.info?.requested ?? [];
  const when = [e.date && formatDate(e.date), e.startTime, e.venue].filter(Boolean).join(" · ");
  const places = ["1st", "2nd", "3rd", "4th"];
  return (
    <>
      <div className="round-head">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{when || "Team tournament"}</span>
          <h1 className="title">{e.name}</h1>
        </div>
        <div className="stats">
          <span>
            <strong>{left}</strong> of {e.maxTeams} spots left
          </span>
        </div>
      </div>
      <Sights />
      <div className="live-grid">
        <div className="stack">
          <div className="roster">
            {e.format && <span className="chip">{e.format}</span>}
            <span className="chip">
              <b>{e.teamSize}</b> players per team
            </span>
            <span className="chip">
              Max <b>{e.slCap}</b> combined SL
            </span>
            <span className="chip">
              <b>${e.teamFee}</b> per team
            </span>
          </div>
          {e.prizes.some((p) => p > 0) && (
            <div className="card" style={{ gap: 0 }}>
              {e.prizes.map((p, i) => (
                <div key={i} className={`money${i === 0 ? " big" : ""}`}>
                  <span>{places[i] ?? `${i + 1}th`} place</span>
                  <b>${p.toLocaleString()}</b>
                </div>
              ))}
            </div>
          )}
          <TeamSignup e={e} full={left === 0} signup={signup} />
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <span className="label muted">Teams in ({secured.length})</span>
          {secured.length === 0 ? (
            <p className="empty">No teams confirmed yet. Be the first.</p>
          ) : (
            <div className="list">
              {secured.map((t, i) => (
                <div key={t.id} className="person">
                  <div className="person-top">
                    <strong>
                      {i + 1}. {t.name}
                    </strong>
                    <span className="small muted">SL {teamSl(t)}</span>
                  </div>
                  <span className="small muted">{t.players.map((p) => `${p.name} (${p.sl})`).join(", ")}</span>
                </div>
              ))}
            </div>
          )}
          {pending.length > 0 && (
            <>
              <span className="label muted">Waiting on a deposit ({pending.length})</span>
              <div className="list">
                {pending.map((t) => (
                  <div key={t.id} className="list-row out">
                    <strong>{t.name}</strong>
                    <span className="small">SL {teamSl(t)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {requested.length > 0 && (
            <>
              <span className="label muted">Waiting for the host ({requested.length})</span>
              <div className="list">
                {requested.map((name, i) => (
                  <div key={i} className="list-row out">
                    <strong>{name}</strong>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

type Sent = { reply: TeamSignupReply; team: string };

/** How to register: the form while sign-ups are open, the director's note otherwise. */
function TeamSignup({ e, full, signup }: { e: PublicTeamEvent; full: boolean; signup: Signup }) {
  const hydrated = useHydrated();
  const [form, setForm] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const { info } = signup;
  // Only the director's own device keeps the event.
  const isDirector = useMemo(() => hydrated && loadLocal(e.id) !== null, [hydrated, e.id]);

  if (sent) return <SentBanner e={e} sent={sent} />;

  if (info?.open) {
    if (form) {
      return (
        <TeamSignupForm
          e={e}
          full={full}
          onCancel={() => setForm(false)}
          onSent={(next) => {
            setSent(next);
            void signup.refresh();
          }}
        />
      );
    }
    return (
      <div className="banner stack" style={{ gap: 8 }}>
        <span className="label">{full ? "Field is full" : "Register your team"}</span>
        <span>
          {full ? "New teams can join the waiting list." : `A $${e.deposit} deposit holds your team's spot.`}
          {e.registerInfo ? ` ${e.registerInfo}` : ""}
        </span>
        <button className="btn primary" onClick={() => setForm(true)}>
          {full ? "Join the waiting list" : "Register your team"}
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="banner stack" style={{ gap: 4 }}>
        <span className="label">{full ? "Field is full" : "To register"}</span>
        <span>
          {full ? "New teams can still join the waiting list." : `A $${e.deposit} deposit holds your team's spot.`}
          {e.registerInfo ? ` ${e.registerInfo}` : ""}
        </span>
      </div>
      {/* Once the database has answered: closed, or never opened. */}
      {isDirector && info !== undefined && (
        <p className="small muted">
          Only you see this: sign-ups are closed, so players see the note above and no way to register.{" "}
          <Link href={`/team/${e.id}`}>Open them in the Sign-ups tab</Link>.
        </p>
      )}
    </>
  );
}

function SentBanner({ e, sent }: { e: PublicTeamEvent; sent: Sent }) {
  const { status } = sent.reply;
  return (
    <div className="banner stack" style={{ gap: 4 }} role="status">
      <span className="label">{status === "listed" ? "Already registered" : status === "waitlisted" ? "You're on the waiting list" : "Registration sent"}</span>
      <span>
        {status === "listed"
          ? "This phone number has already registered a team for this event. Ask the host if you're not sure about your spot."
          : status === "waitlisted"
            ? `The field is full, so ${sent.team} is on the waiting list. The host will contact you if a spot opens up.`
            : `${sent.team} is pending until the host confirms it and the $${e.deposit} deposit is paid. The host will contact you to arrange it. Nothing is paid here.`}
      </span>
    </div>
  );
}

type Form = { teamName: string; captainName: string; captainPhone: string; email: string; players: { name: string; sl: string }[] };

const toInput = (f: Form): TeamSignupInput => ({
  teamName: f.teamName,
  captainName: f.captainName,
  captainPhone: f.captainPhone,
  email: f.email,
  players: f.players.map((p) => ({ name: p.name, sl: p.sl === "" ? NaN : Number(p.sl) })),
});

function TeamSignupForm({ e, full, onCancel, onSent }: { e: PublicTeamEvent; full: boolean; onCancel: () => void; onSent: (sent: Sent) => void }) {
  const [f, setF] = useState<Form>({
    teamName: "",
    captainName: "",
    captainPhone: "",
    email: "",
    players: Array.from({ length: e.teamSize }, () => ({ name: "", sl: "" })),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // A second tap while the first is still in flight must not send twice.
  const inFlight = useRef(false);
  const input = toInput(f);
  const total = teamSl(input);

  const set = (key: "teamName" | "captainName" | "captainPhone" | "email") => (ev: React.ChangeEvent<HTMLInputElement>) =>
    setF((x) => ({ ...x, [key]: ev.target.value }));
  const setPlayer = (i: number, patch: Partial<{ name: string; sl: string }>) =>
    setF((x) => ({ ...x, players: x.players.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (inFlight.current) return;
    const problems = checkTeamSignup(input, e);
    if (problems.length > 0) return setProblem(problems[0]);
    inFlight.current = true;
    setSending(true);
    setProblem(null);
    const result = await registerTeam(e.id, input);
    inFlight.current = false;
    setSending(false);
    if (!result.ok) return setProblem(result.error);
    onSent({ reply: result.value, team: input.teamName.trim() });
  };

  return (
    <form className="card" onSubmit={submit} noValidate aria-label="Team registration">
      <span className="label">{full ? "Join the waiting list" : "Register your team"}</span>
      <label className="field">
        <span>Team name</span>
        <input className="input" value={f.teamName} onChange={set("teamName")} autoComplete="off" autoCapitalize="words" />
      </label>
      <label className="field">
        <span>Captain&apos;s name</span>
        <input className="input" value={f.captainName} onChange={set("captainName")} autoComplete="name" autoCapitalize="words" />
      </label>
      <div className="field">
        <label htmlFor="team-signup-phone">Captain&apos;s phone</label>
        <input
          id="team-signup-phone"
          className="input"
          type="tel"
          inputMode="tel"
          value={f.captainPhone}
          onChange={set("captainPhone")}
          autoComplete="tel"
          aria-describedby="team-contact-note"
        />
        {/* Outside the label, so the field's name stays "Captain's phone". */}
        <span id="team-contact-note" className="small muted">
          Only the host sees the phone and email. Everyone else sees the team and player names.
        </span>
      </div>
      <label className="field">
        <span>Email (optional)</span>
        <input className="input" type="email" value={f.email} onChange={set("email")} autoComplete="email" />
      </label>
      <span className="small muted">
        All {e.teamSize} players with their skill level (SL), the captain too if they play. Combined SL can be up to {e.slCap}.
      </span>
      {f.players.map((p, i) => (
        <div key={i} className="player-row">
          <label className="field">
            <span>Player {i + 1}</span>
            <input className="input" value={p.name} onChange={(x) => setPlayer(i, { name: x.target.value })} autoComplete="off" autoCapitalize="words" />
          </label>
          <label className="field">
            <span>SL</span>
            <input
              className="input"
              inputMode="numeric"
              value={p.sl}
              onChange={(x) => setPlayer(i, { sl: x.target.value.replace(/[^0-9]/g, "").slice(0, 1) })}
            />
          </label>
        </div>
      ))}
      <div className="money">
        <span>Combined skill level</span>
        <b style={{ color: total > e.slCap ? "var(--warn)" : undefined }}>
          {total} / {e.slCap}
        </b>
      </div>
      {problem && (
        <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
          {problem}
        </p>
      )}
      <div className="confirm">
        <button className="btn primary" type="submit" disabled={sending}>
          {sending ? "Sending" : full ? "Join the waiting list" : "Send registration"}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
