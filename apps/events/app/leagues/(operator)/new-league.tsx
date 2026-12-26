"use client";

// Start a league (docs/specs/leagues.md, L7). The server answers the league's
// operator key once (D-B05); this device keeps it, and the screen shows it so
// the operator can keep a copy for another phone.

import Link from "next/link";
import { useId, useState } from "react";
import { errorsOf, leagueCall } from "@/lib/leagues/api";
import { deviceStore, saveLeague } from "@/lib/leagues/saved";
import { madeAndLink } from "@/lib/device-access-browser";
import type { NewLeagueReply } from "@/lib/leagues/types";
import { LIMITS } from "@/lib/leagues/view";
import { CopyButton, LeagueFrame, Problem } from "../shared";
import { HallPicker } from "./hall-picker";

export default function NewLeague() {
  const nameId = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [made, setMade] = useState<{ id: string; name: string; key: string; kept: boolean } | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErrors({ name: "Give the league a name." });
    setBusy(true);
    const r = await leagueCall<NewLeagueReply>("POST", "", { body: { name: name.trim() } });
    setBusy(false);
    if (!r.ok) return setErrors(errorsOf(r));
    const kept = saveLeague(deviceStore(), { id: r.data.league.id, name: r.data.league.name, key: r.data.operatorKey });
    // Signed in: the league is linked to the account, so "Get my events back" finds it on a new device.
    madeAndLink("league", r.data.league.id, r.data.operatorKey);
    setMade({ id: r.data.league.id, name: r.data.league.name, key: r.data.operatorKey, kept });
  };

  if (made) {
    return (
      <LeagueFrame eyebrow="League made" title={made.name}>
        <section className="card stack">
          <h2 className="lg-sub">Your operator key</h2>
          <p className="small">
            This key runs the league: seasons, teams, results. It&apos;s shown once. {made.kept ? "This phone keeps it." : "This phone couldn't keep it, so copy it now."} Keep a copy somewhere safe to run the
            league from another device, and don&apos;t share it with players.
          </p>
          <p className="lg-key" aria-label="Operator key">
            {made.key}
          </p>
          <div className="btn-row">
            <CopyButton text={made.key} label="Copy key" />
            <Link className="btn primary" href={`/leagues/${made.id}/manage`}>
              Set up a season
            </Link>
          </div>
        </section>
        <HallPicker leagueId={made.id} operatorKey={made.key} keyShownOnce={!made.kept} />
      </LeagueFrame>
    );
  }

  return (
    <LeagueFrame eyebrow="Leagues" title="Start a league">
      <form className="card stack" onSubmit={create} noValidate>
        <p className="small muted">A league runs weekly team seasons: divisions, a round robin schedule, standings and playoffs.</p>
        <label className="field" htmlFor={nameId}>
          <span>League name</span>
          <input
            id={nameId}
            value={name}
            maxLength={LIMITS.nameMax}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${nameId}-err` : undefined}
            autoComplete="off"
          />
          {errors.name && (
            <span className="field-error" id={`${nameId}-err`}>
              {errors.name}
            </span>
          )}
        </label>
        <Problem text={errors[""]} />
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Making the league…" : "Make the league"}
        </button>
      </form>
    </LeagueFrame>
  );
}
