"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { formatDate } from "@/components/ui";
import { createTournament } from "@runout/domain/engine";
import { MAX_ENTRY, parseWhole } from "@runout/domain/money";
import { createTeamEvent } from "@runout/domain/teams";
import { useHydrated } from "@/lib/hydrated";
import { secureRandom } from "@runout/domain/random";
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
  // A field's reason shows once the field has been left or create was tapped.
  const [checked, setChecked] = useState({ entryFee: false, tables: false });
  const fee = parseWhole(entryFee, { money: true, max: MAX_ENTRY });
  const tableCount = parseWhole(tables, { min: 1, max: 100 });
  const feeError = checked.entryFee && !fee.ok ? fee.error : null;
  const tablesError = checked.tables && !tableCount.ok ? tableCount.error : null;
  const [problem, setProblem] = useState<string | null>(null);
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
    // A typo is never turned into a number: "2O" is not a free event.
    if (!fee.ok || !tableCount.ok) {
      setChecked({ entryFee: true, tables: true });
      document.getElementById(fee.ok ? "new-tables" : "new-entry-fee")?.focus();
      return;
    }
    // The seed that fixes every round's shuffle comes from the phone's secure random source.
    const t = createTournament({ name, date, entryFee: fee.value, tables: tableCount.value }, secureRandom);
    const key = newKey();
    if (!saveLocal({ t, key, undo: [], rev: 0, unsent: true })) return setProblem(STORAGE_PROBLEM);
    router.push(`/t/${t.id}`);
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
            <div className="field">
              <label htmlFor="new-entry-fee">Entry fee ($)</label>
              <input
                id="new-entry-fee"
                className="input"
                inputMode="numeric"
                value={entryFee}
                onChange={(e) => setEntryFee(e.target.value)}
                onBlur={() => setChecked((c) => ({ ...c, entryFee: true }))}
                aria-invalid={feeError ? true : undefined}
                aria-describedby={feeError ? "new-entry-fee-error" : "new-entry-fee-hint"}
              />
              {feeError ? (
                <span id="new-entry-fee-error" className="field-error" role="alert">
                  {feeError}
                </span>
              ) : (
                <span id="new-entry-fee-hint" className="small muted">
                  0 for a free event
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="new-tables">Tables</label>
              <input
                id="new-tables"
                className="input"
                inputMode="numeric"
                value={tables}
                onChange={(e) => setTables(e.target.value)}
                onBlur={() => setChecked((c) => ({ ...c, tables: true }))}
                aria-invalid={tablesError ? true : undefined}
                aria-describedby={tablesError ? "new-tables-error" : undefined}
              />
              {tablesError && (
                <span id="new-tables-error" className="field-error" role="alert">
                  {tablesError}
                </span>
              )}
            </div>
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
                <Link key={s.id} href={s.kind === "team" ? `/team/${s.id}` : `/t/${s.id}`} className="list-row" style={{ color: "inherit", textDecoration: "none" }}>
                  <strong>{s.name}</strong>
                  <span className="small muted">{s.date ? formatDate(s.date) : ""}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
