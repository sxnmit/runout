"use client";

// Making a team (docs/specs/leagues.md, L3 and L8): the captain's details and
// the codes the server answers once. Used by the public league page (a captain
// signs up) and the operator's screen (the operator adds a team for a captain).

import Link from "next/link";
import { useId, useState } from "react";
import { errorsOf, leagueCall, seasonPath } from "@/lib/leagues/api";
import type { LeagueSeason, NewTeamReply } from "@/lib/leagues/types";
import { LIMITS, joinLink } from "@/lib/leagues/view";
import { CopyButton, Problem } from "./shared";

/** A new team: shared by the operator's screen and the public page's captain sign-up. */
export function NewTeamForm({ leagueId, season, onMade, onCancel }: { leagueId: string; season: LeagueSeason; onMade: (r: NewTeamReply) => void; onCancel?: () => void }) {
  const id = useId();
  const [f, setF] = useState({ name: "", divisionId: season.divisions[0]?.id ?? "", captain: "", phone: "", email: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const err = (k: string) => errors[k] ?? errors[`captain.${k}`];
  return (
    <form
      className="stack"
      aria-label="New team"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await leagueCall<NewTeamReply>("POST", `${seasonPath(leagueId, season.id)}/teams`, {
          body: { name: f.name.trim(), divisionId: f.divisionId, captain: { name: f.captain.trim(), phone: f.phone.trim(), ...(f.email.trim() ? { email: f.email.trim() } : {}) } },
        });
        setBusy(false);
        if (!r.ok) return setErrors(errorsOf(r));
        onMade(r.data);
      }}
    >
      <label className="field" htmlFor={`${id}-n`}>
        <span>Team name</span>
        <input id={`${id}-n`} value={f.name} maxLength={LIMITS.nameMax} onChange={set("name")} aria-invalid={err("name") ? true : undefined} />
        {errors.name && <span className="field-error">{errors.name}</span>}
      </label>
      {season.divisions.length > 1 && (
        <label className="field" htmlFor={`${id}-d`}>
          <span>Division</span>
          <select id={`${id}-d`} value={f.divisionId} onChange={set("divisionId")}>
            {season.divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field" htmlFor={`${id}-c`}>
        <span>Captain&apos;s name</span>
        <input id={`${id}-c`} value={f.captain} autoComplete="name" onChange={set("captain")} aria-invalid={errors["captain.name"] ? true : undefined} />
      </label>
      <label className="field" htmlFor={`${id}-p`}>
        <span>Captain&apos;s phone</span>
        <input id={`${id}-p`} type="tel" value={f.phone} autoComplete="tel" onChange={set("phone")} aria-invalid={err("phone") ? true : undefined} />
        {err("phone") && <span className="field-error">{err("phone")}</span>}
      </label>
      <label className="field" htmlFor={`${id}-e`}>
        <span>Captain&apos;s email (optional)</span>
        <input id={`${id}-e`} type="email" value={f.email} autoComplete="email" onChange={set("email")} />
      </label>
      <p className="small muted">The phone and email stay private to the league&apos;s operator. The public page shows only names.</p>
      <Problem text={errors[""]} />
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={busy || !f.divisionId}>
          {busy ? "Making the team…" : "Make the team"}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** The codes a new team gets, shown once to whoever made it. */
export function MadeTeam({ reply, leagueId, onClose }: { reply: NewTeamReply; leagueId: string; onClose?: () => void }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const link = joinLink(origin, reply.joinCode);
  return (
    <div className="stack card" role="status">
      <h3 className="lg-sub">{reply.team.name} is in</h3>
      <p className="small">Players join with this link. Share it with your team only.</p>
      <p className="lg-key">{link}</p>
      <p className="small">The captain code runs the team: roster and results. It&apos;s shown once; keep it private.</p>
      <p className="lg-key" aria-label="Captain code">
        {reply.captainCode}
      </p>
      <div className="btn-row">
        <CopyButton text={link} label="Copy join link" />
        <CopyButton text={reply.captainCode} label="Copy captain code" />
        <Link className="btn small primary" href={`/leagues/team/${leagueId}/${reply.team.seasonId}/${reply.team.id}`}>
          Team page
        </Link>
        {onClose && (
          <button type="button" className="btn small" onClick={onClose}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
