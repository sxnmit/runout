"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { formatDate } from "@/components/ui";
import { FLASH, showQuestion } from "@/components/event-actions";
import { MySignupsLink } from "@/components/my-signups";
import { createTournament } from "@runout/domain/engine";
import { MAX_ENTRY, parseWhole } from "@runout/domain/money";
import { createTeamEvent } from "@runout/domain/teams";
import { useHydrated } from "@/lib/hydrated";
import { secureRandom } from "@runout/domain/random";
<<<<<<< HEAD
import { cloudEnabled, listLocal, loadLocal, newKey, removeLocal, saveLocal, type IndexEntry } from "@/lib/store";
import { UnsentNote, useFlushStatus } from "@/components/unsent";
=======
import { startRunAgain } from "@/lib/repeat";
import { listLocal, newKey, saveLocal } from "@/lib/store";
>>>>>>> 8976c0ac9a010f929e851acadd332b839b03497d

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const STORAGE_PROBLEM = "This phone could not save the event. Free up storage or leave private browsing, then try again.";

export default function Home() {
  const router = useRouter();
  const hydrated = useHydrated();
  // Sending events that are only on this phone, which runs on every page load.
  const flush = useFlushStatus();
  // Saved events and today's date only exist in the browser. Read again as the flush sends each one;
  // once it has tried, an event it could not send is marked.
  const [removed, setRemoved] = useState<string[]>([]);
  const saved = useMemo(() => {
    if (!hydrated) return [];
    const tried = flush.state === "done" || flush.state === "offline";
    return listLocal()
      .filter((s) => !removed.includes(s.id))
      .map((e) => ({ ...e, notSent: tried && loadLocal(e.id)?.unsent === true }));
  }, [hydrated, flush, removed]);
  // What the last screen wanted said, such as an event that was just deleted. Shown once.
  const flash = useMemo(() => (hydrated ? readFlash() : null), [hydrated]);
  // The flash is what the director is told after leaving an event's screen
  // (removed, deleted), so it takes the keyboard focus, as a banner would.
  const flashRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!flash) return;
    clearFlash();
    flashRef.current?.focus();
  }, [flash]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // The row whose Remove button takes the keyboard focus when next drawn:
  // the one whose "Keep it" was pressed, or the neighbour of a removed row.
  const kept = useRef<string | null>(null);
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
        <div className="top-actions">
          <MySignupsLink always />
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {flash && (
          <p className="banner" role="status" tabIndex={-1} ref={flashRef}>
            {flash}
          </p>
        )}
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Pool tournaments, run from your phone</span>
          <h1 className="title" tabIndex={-1} ref={titleRef}>
            New event
          </h1>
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
            <UnsentNote status={flush} />
            <div className="list">
<<<<<<< HEAD
              {saved.map((s) =>
                removing === s.id ? (
                  <RemoveRow
                    key={s.id}
                    entry={s}
                    onRemove={() => {
                      // Its button is gone: focus the next row's Remove (the one
                      // before when it was last), or the heading when none are left.
                      const i = saved.findIndex((x) => x.id === s.id);
                      const neighbour = saved[i + 1] ?? saved[i - 1];
                      if (neighbour) kept.current = neighbour.id;
                      else titleRef.current?.focus();
                      removeLocal(s.id);
                      setRemoved((r) => [...r, s.id]);
                      setRemoving(null);
                    }}
                    onKeep={() => {
                      kept.current = s.id;
                      setRemoving(null);
                    }}
                  />
                ) : (
                  <div key={s.id} className="list-row">
                    <Link
                      href={s.kind === "team" ? `/team/${s.id}` : `/t/${s.id}`}
                      style={{ color: "inherit", textDecoration: "none", flex: 1, display: "flex", justifyContent: "space-between", gap: 8 }}
                    >
                      <span className="stack" style={{ gap: 2 }}>
                        <strong>{s.name}</strong>
                        {s.notSent && <span className="tag warn">Not sent</span>}
                      </span>
                      <span className="small muted">{s.date ? formatDate(s.date) : ""}</span>
                    </Link>
                    <button
                      className="btn small"
                      ref={(b) => {
                        if (b && kept.current === s.id) {
                          kept.current = null;
                          b.focus();
                        }
                      }}
                      onClick={() => setRemoving(s.id)}
                      aria-label={`Remove ${s.name} from this phone`}
                    >
                      Remove
                    </button>
                  </div>
                ),
              )}
=======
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
>>>>>>> 8976c0ac9a010f929e851acadd332b839b03497d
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

function readFlash(): string | null {
  try {
    return sessionStorage.getItem(FLASH);
  } catch {
    return null;
  }
}

function clearFlash() {
  try {
    sessionStorage.removeItem(FLASH);
  } catch {
    // Nothing was stored.
  }
}

/** The confirm step for taking one saved event off this phone, in place of its row. */
function RemoveRow({ entry, onRemove, onKeep }: { entry: IndexEntry; onRemove: () => void; onKeep: () => void }) {
  const copy = loadLocal(entry.id);
  // Never sent to the database: this phone holds the only copy.
  const onlyHere = !cloudEnabled || !copy || (copy.rev ?? 0) === 0;
  // Its question takes the focus, like every confirm card: the Remove button that opened it is gone.
  const box = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLElement>(null);
  useEffect(() => showQuestion(box.current, title.current), []);
  return (
    <div className="card" role="group" aria-label={`Remove ${entry.name}`} ref={box}>
      <strong tabIndex={-1} ref={title}>
        Remove {entry.name} from this phone?
      </strong>
      {onlyHere ? (
        <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
          This event is only on this phone. Removing it here loses it for good.
        </p>
      ) : (
        <p className="small">
          It stays online and its links keep working. Open the director link to bring it back here.
          {copy?.unsent ? " Your latest changes haven't reached the server yet and will be lost." : ""}
        </p>
      )}
      <div className="confirm">
        <button className="btn danger" onClick={onRemove}>
          Remove from this phone
        </button>
        <button className="btn" onClick={onKeep}>
          Keep it
        </button>
      </div>
    </div>
  );
}
