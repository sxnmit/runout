"use client";

import { useCallback, useEffect, useState } from "react";
import { isOnTeamList, requestToTeam, type TeamRequest } from "@runout/domain/team-signup";
import { addTeam, teamSl, type TeamEvent } from "@runout/domain/teams";
import { fetchTeamRequests, saveTeamSignup, setTeamRequestStatus, type TeamSignupAdmin } from "@/lib/signup-api";
import { cloudEnabled } from "@/lib/store";
import { usePolling } from "@/lib/use-polling";
import type { Apply } from "@/lib/use-event";

const POLL_MS = 6000;

type Problem = { message: string; scriptMissing: boolean };

/**
 * The team requests for an event, kept up to date while the director screen is
 * open, so the tab can show how many are waiting and the share button can say
 * whether players can register from the link.
 */
export function useTeamRequests(id: string, directorKey: string | null) {
  const [data, setData] = useState<TeamSignupAdmin | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const refresh = useCallback(async () => {
    if (!directorKey) return;
    const result = await fetchTeamRequests(id, directorKey);
    if (result.ok) {
      setData(result.value);
      setProblem(null);
    } else {
      setProblem({ message: result.error, scriptMissing: Boolean(result.scriptMissing) });
    }
  }, [id, directorKey]);

  usePolling(refresh, POLL_MS, cloudEnabled && directorKey !== null);

  return { data, problem, refresh };
}

export type TeamRequests = ReturnType<typeof useTeamRequests>;

/** The director's side of team sign-up: open it, share the page, and add or decline the teams that ask. */
export function TeamSignupsTab({
  e,
  directorKey,
  requests,
  apply,
  share,
  say,
}: {
  e: TeamEvent;
  directorKey: string;
  requests: TeamRequests;
  apply: Apply<TeamEvent>;
  share: () => void;
  say: (msg: string) => void;
}) {
  const { data, problem, refresh } = requests;

  // The list is kept up to date in the background; opening the tab fetches it now.
  useEffect(() => {
    if (cloudEnabled) void refresh();
  }, [refresh]);

  if (!cloudEnabled) {
    return <p className="empty">Sign-ups need the database to be connected. See the README.</p>;
  }

  if (!data) {
    return problem ? (
      <div className="stack">
        <p className="empty">{problem.message}</p>
        {problem.scriptMissing && (
          <p className="small muted">
            In the Supabase SQL editor, paste and run every file in <code>packages/db/supabase/migrations</code>, one at a time in number order, then reopen this tab.
          </p>
        )}
      </div>
    ) : (
      // Nothing to change until the setting has loaded: a tap now could close sign-ups that are open.
      <p className="empty">Loading sign-ups</p>
    );
  }

  const fresh = data.requests.filter((r) => r.status === "new");
  const added = data.requests.filter((r) => r.status === "added");
  const declined = data.requests.filter((r) => r.status === "declined");

  const toggle = async () => {
    const result = await saveTeamSignup(e.id, directorKey, !data.open);
    if (!result.ok) return say(result.error);
    await refresh();
  };

  const mark = async (r: TeamRequest, status: "added" | "declined") => {
    const result = await setTeamRequestStatus(e.id, directorKey, r.id, status);
    if (!result.ok) {
      say(status === "added" ? `${r.teamName} is on your team list, but the request could not be marked added: ${result.error}` : result.error);
      return;
    }
    await refresh();
  };

  // A team already on the list (added earlier, then the request could not be
  // marked) is only marked, never added twice.
  const add = (r: TeamRequest) => {
    if (!isOnTeamList(e, r) && !apply((x) => addTeam(x, requestToTeam(r)))) return;
    void mark(r, "added");
  };

  return (
    <div className="stack">
      <div className="card">
        <span className="label">Team sign-up</span>
        <button className={`btn${data.open ? " primary" : ""}`} aria-pressed={data.open} onClick={toggle}>
          {data.open ? "Sign-ups are open" : "Sign-ups are closed. Tap to open"}
        </button>
        <button className="btn" onClick={share}>
          Share the sign-up page
        </button>
        <p className="small muted">
          {data.open
            ? "Captains register from the sign-up page with each player's name and SL. A team you add here waits on its deposit like any other."
            : "While sign-ups are closed, the sign-up page shows your teams and how to register, with no form."}{" "}
          Only you see a captain&apos;s phone and email.
        </p>
      </div>

      <span className="label muted">Asking to join ({fresh.length})</span>
      {fresh.length === 0 ? <p className="empty">No team has asked yet.</p> : <div className="list">{fresh.map((r) => <RequestCard key={r.id} e={e} r={r} onAdd={() => add(r)} onDecline={() => mark(r, "declined")} />)}</div>}

      {(added.length > 0 || declined.length > 0) && (
        <p className="small muted">{[added.length > 0 && `${added.length} added to your teams`, declined.length > 0 && `${declined.length} declined`].filter(Boolean).join(" · ")}</p>
      )}
    </div>
  );
}

function RequestCard({ e, r, onAdd, onDecline }: { e: TeamEvent; r: TeamRequest; onAdd: () => void; onDecline: () => void }) {
  const sl = teamSl(r);
  return (
    <section className="card" aria-label={r.teamName}>
      <div className="card-head">
        <strong style={{ fontSize: 17 }}>{r.teamName}</strong>
        {r.waitlist && <span className="tag warn">Waiting list</span>}
      </div>
      <div className="roster">
        {r.players.map((p) => (
          <span key={p.name} className="chip">
            {p.name} <b>{p.sl}</b>
          </span>
        ))}
        <span className="chip total">
          SL <b>{sl}</b>
        </span>
      </div>
      <p className="small muted">{[`Captain: ${r.captainName}`, r.phone, r.email].filter(Boolean).join(" · ")}</p>
      {sl > e.slCap && <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>Over your SL cap of {e.slCap}</p>}
      <div className="person-actions">
        <button className="btn small primary" onClick={onAdd}>
          Add team
        </button>
        <button className="btn small danger" onClick={onDecline}>
          Decline
        </button>
      </div>
    </section>
  );
}
