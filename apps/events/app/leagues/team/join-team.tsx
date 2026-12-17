"use client";

// Joining a team with the captain's link (docs/specs/leagues.md, L3 and L8).
// The join code rides in the link's fragment, so it never reaches a server
// log. The player's leave code is answered once and kept on this device.

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { errorsOf, leagueCall } from "@/lib/leagues/api";
import { deviceStore, saveTeam } from "@/lib/leagues/saved";
import type { JoinReply } from "@/lib/leagues/types";
import { codeFromHash } from "@/lib/leagues/view";
import { LeagueFrame, Problem } from "../shared";

export default function JoinTeam() {
  const id = useId();
  const router = useRouter();
  const [code, setCode] = useState<string | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", phone: "", email: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // The code is in the fragment, which only the browser can read.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCode(codeFromHash(window.location.hash));
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  if (code === undefined) return <LeagueFrame eyebrow="Leagues" title="Join a team">{null}</LeagueFrame>;
  if (code === null)
    return (
      <LeagueFrame eyebrow="Leagues" title="Join a team">
        <p className="banner warn" role="alert">
          This join link is missing its code. Ask your captain to send it again.
        </p>
      </LeagueFrame>
    );

  return (
    <LeagueFrame eyebrow="Leagues" title="Join a team">
      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await leagueCall<JoinReply>("POST", "/join", { body: { code, name: f.name.trim(), phone: f.phone.trim(), ...(f.email.trim() ? { email: f.email.trim() } : {}) } });
          setBusy(false);
          if (!r.ok) return setErrors(errorsOf(r));
          const t = r.data.team;
          saveTeam(deviceStore(), { leagueId: t.leagueId, seasonId: t.seasonId, teamId: t.id, name: t.name, rosterId: r.data.rosterId, leaveCode: r.data.leaveCode });
          router.push(`/leagues/team/${t.leagueId}/${t.seasonId}/${t.id}`);
        }}
      >
        <p className="small">Your captain sent you this link to join their team. Your phone and email stay private to the league&apos;s operator; teammates and the public page see your name.</p>
        <label className="field" htmlFor={`${id}-n`}>
          <span>Your name</span>
          <input id={`${id}-n`} value={f.name} autoComplete="name" onChange={set("name")} aria-invalid={errors.name ? true : undefined} />
          {errors.name && <span className="field-error">{errors.name}</span>}
        </label>
        <label className="field" htmlFor={`${id}-p`}>
          <span>Your phone</span>
          <input id={`${id}-p`} type="tel" value={f.phone} autoComplete="tel" onChange={set("phone")} aria-invalid={errors.phone ? true : undefined} />
          {errors.phone && <span className="field-error">{errors.phone}</span>}
        </label>
        <label className="field" htmlFor={`${id}-e`}>
          <span>Your email (optional)</span>
          <input id={`${id}-e`} type="email" value={f.email} autoComplete="email" onChange={set("email")} aria-invalid={errors.email ? true : undefined} />
          {errors.email && <span className="field-error">{errors.email}</span>}
        </label>
        <Problem text={errors[""]} />
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Joining…" : "Join the team"}
        </button>
      </form>
    </LeagueFrame>
  );
}
