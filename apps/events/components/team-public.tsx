"use client";

import { CancelledNotice, Sights, formatDate } from "@/components/ui";
import { teamSl, type PublicTeamEvent } from "@runout/domain/teams";

/** The public sign-up board for a team event. Shows nothing private. */
export default function TeamPublic({ e }: { e: PublicTeamEvent }) {
  const secured = e.teams.filter((t) => t.secured);
  const pending = e.teams.filter((t) => !t.secured);
  const left = Math.max(0, e.maxTeams - secured.length);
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
          {e.cancelled ? (
            <CancelledNotice cancelled={e.cancelled} />
          ) : (
            <div className="banner stack" style={{ gap: 4 }}>
              <span className="label">{left > 0 ? "To register" : "Field is full"}</span>
              <span>
                {left > 0
                  ? `A $${e.deposit} deposit holds your team's spot.`
                  : "New teams can still join the waiting list."}
                {e.registerInfo ? ` ${e.registerInfo}` : ""}
              </span>
            </div>
          )}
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
        </div>
      </div>
    </>
  );
}
