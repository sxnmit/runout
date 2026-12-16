"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { formatDate } from "@/components/ui";
import { createTournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { useHydrated } from "@/lib/hydrated";
import { secureRandom } from "@runout/domain/random";
import { startRunAgain } from "@/lib/repeat";
import { listLocal, newKey, saveLocal } from "@/lib/store";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const STORAGE_PROBLEM = "This phone could not save the event. Free up storage or leave private browsing, then try again.";

export default function Home() {
  const router = useRouter();
  const hydrated = useHydrated();
  // Saved events and today's date only exist in the browser.
  const saved = useMemo(() => (hydrated ? listLocal() : []), [hydrated]);
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  const date = dateDraft ?? (hydrated ? today() : "");
  const [entryFee, setEntryFee] = useState("30");
  const [tables, setTables] = useState("2");
  const [kind, setKind] = useState<"lives" | "team">("lives");
  const [problem, setProblem] = useState<string | null>(null);
  const [againProblem, setAgainProblem] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const name = nameDraft ?? (kind === "team" ? "Team tournament" : "9-Ball Lives");

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === "team") {
      const ev = createTeamEvent({ name, date });
      const key = newKey();
      // The director screen publishes it. Sending it from here as well would race that first save.
      if (!saveLocal({ t: ev, key, undo: [], rev: 0, unsent: true })) return setProblem(STORAGE_PROBLEM);
      router.push(`/team/${ev.id}`);
      return;
    }
    // The seed that fixes every round's shuffle comes from the phone's secure random source.
    const t = createTournament(
      {
        name,
        date,
        entryFee: Math.max(0, Math.round(Number(entryFee)) || 0),
        tables: Math.max(1, Math.round(Number(tables)) || 1),
      },
      secureRandom,
    );
    const key = newKey();
    if (!saveLocal({ t, key, undo: [], rev: 0, unsent: true })) return setProblem(STORAGE_PROBLEM);
    router.push(`/t/${t.id}`);
  };

  // Next week's event from one on this device: same settings, new id and key, no players yet.
  const runAgain = (id: string) => {
    const result = startRunAgain(id, today());
    if (!result.ok) return setAgainProblem(result.error);
    router.push(`/t/${result.id}`);
  };

  return (
    <main className="app">
      <header className="top">
        <Logo />
        <ThemeToggle />
      </header>
      <div className="content">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Pool tournaments, run from your phone</span>
          <h1 className="title">New event</h1>
        </div>
        <form className="card" onSubmit={create}>
          <div className="seg" role="group" aria-label="Event type">
            <button type="button" aria-pressed={kind === "lives"} onClick={() => setKind("lives")}>
              Lives tournament
            </button>
            <button type="button" aria-pressed={kind === "team"} onClick={() => setKind("team")}>
              Team event
            </button>
          </div>
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setNameDraft(e.target.value)} required />
          </label>
          <label className="field">
            <span>Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDateDraft(e.target.value)} />
          </label>
          {kind === "team" && (
            <p className="small muted">Team size, fees, cap and prizes are set on the next screen.</p>
          )}
          <div className="grid-2" hidden={kind === "team"}>
            <label className="field">
              <span>Entry fee ($)</span>
              <input
                className="input"
                inputMode="numeric"
                value={entryFee}
                onChange={(e) => setEntryFee(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Tables</span>
              <input className="input" inputMode="numeric" value={tables} onChange={(e) => setTables(e.target.value)} />
            </label>
          </div>
          {problem && (
            <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
              {problem}
            </p>
          )}
          <button className="btn primary" type="submit">
            {kind === "team" ? "Create and open registration" : "Create and add players"}
          </button>
        </form>

        {saved.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <span className="label muted">On this device</span>
            <div className="list">
              {saved.map((s) => (
                <div key={s.id} className="list-row">
                  <Link
                    href={s.kind === "team" ? `/team/${s.id}` : `/t/${s.id}`}
                    className="list-row"
                    style={{ color: "inherit", textDecoration: "none", flex: 1, minWidth: 0 }}
                  >
                    <strong>{s.name}</strong>
                    <span className="small muted">{s.date ? formatDate(s.date) : ""}</span>
                  </Link>
                  {/* Lives tournaments only: a team event has its own setup. */}
                  {s.kind !== "team" && (
                    <button type="button" className="btn small" aria-label={`Run again: ${s.name}`} onClick={() => runAgain(s.id)}>
                      Run again
                    </button>
                  )}
                </div>
              ))}
            </div>
            {againProblem && (
              <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
                {againProblem}
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
