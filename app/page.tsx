"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo, ThemeToggle, formatDate } from "@/components/ui";
import { createTournament } from "@/lib/engine";
import { createTeamEvent, toPublic } from "@/lib/teams";
import { listLocal, newKey, pushCloud, saveLocal, type IndexEntry } from "@/lib/store";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function Home() {
  const router = useRouter();
  const [saved, setSaved] = useState<IndexEntry[]>([]);
  const [name, setName] = useState("9-Ball Lives");
  const [date, setDate] = useState("");
  const [entryFee, setEntryFee] = useState("30");
  const [tables, setTables] = useState("2");
  const [kind, setKind] = useState<"lives" | "team">("lives");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(listLocal());
    setDate(today());
  }, []);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === "team") {
      const ev = createTeamEvent({ name: name === "9-Ball Lives" ? "" : name, date });
      const key = newKey();
      saveLocal({ t: ev, key, undo: [] });
      void pushCloud(toPublic(ev), key, ev);
      router.push(`/team/${ev.id}`);
      return;
    }
    const t = createTournament({
      name,
      date,
      entryFee: Math.max(0, Math.round(Number(entryFee)) || 0),
      tables: Math.max(1, Math.round(Number(tables)) || 1),
    });
    const key = newKey();
    saveLocal({ t, key, undo: [] });
    void pushCloud(t, key);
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
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="field">
            <span>Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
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
