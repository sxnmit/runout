"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDate } from "@/components/ui";
import { FLASH, showQuestion } from "@/components/event-actions";
import { SiteHeader } from "@/components/site-nav";
import { LandingHero, WhatsOn } from "@/components/landing";
import { TableOutline } from "@/components/table-outline";
import "./home.css";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { createTournament } from "@runout/domain/engine";
import { MAX_ENTRY, parseWhole } from "@runout/domain/money";
import { createTeamEvent } from "@runout/domain/teams";
import { useHydrated } from "@/lib/hydrated";
import { secureRandom } from "@runout/domain/random";
import { cloudEnabled, listLocal, loadLocal, newKey, removeLocal, saveLocal, type IndexEntry } from "@/lib/store";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const STORAGE_PROBLEM = "This phone could not save the event. Free up storage or leave private browsing, then try again.";

export default function Home() {
  const router = useRouter();
  const hydrated = useHydrated();
  // Saved events and today's date only exist in the browser.
  const [removed, setRemoved] = useState<string[]>([]);
  const saved = useMemo(() => (hydrated ? listLocal().filter((s) => !removed.includes(s.id)) : []), [hydrated, removed]);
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

  // The hero's "New event": the form is on this page (further down), so it moves there and puts the cursor in its first box.
  const nameInput = useRef<HTMLInputElement>(null);
  const formSection = useRef<HTMLElement>(null);
  const startNew = () => {
    formSection.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    nameInput.current?.focus({ preventScroll: true });
  };

  return (
    <main className="app home-app">
      <SiteHeader />
      <div className="content home">
        {flash && (
          <p className="banner" role="status" tabIndex={-1} ref={flashRef}>
            {flash}
          </p>
        )}
        <LandingHero onStart={startNew} />
        <WhatsOn />
        <section id="new-event" className="home-grid" aria-labelledby="new-event-title" ref={formSection}>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-1">
              <span className="text-caption font-bold uppercase tracking-[0.08em] text-muted-foreground">Run an event</span>
              <h2 id="new-event-title" className="home-title m-0 font-display text-title font-bold tracking-tight" tabIndex={-1} ref={titleRef}>
                New event
              </h2>
            </div>
            <form className="flex flex-col gap-4 rounded-box border border-solid border-border bg-card p-4" onSubmit={create}>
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
                <input className="input" value={name} onChange={(e) => setNameDraft(e.target.value)} required ref={nameInput} />
              </label>
              <label className="field">
                <span>Date</span>
                <input className="input" type="date" value={date} onChange={(e) => setDateDraft(e.target.value)} />
              </label>
              {kind === "team" && <p className="text-small text-muted-foreground">Team size, fees, cap and prizes are set on the next screen.</p>}
              <div className="grid-2" hidden={kind === "team"}>
                <div className="field">
                  <label htmlFor="new-entry-fee">Entry fee ($)</label>
                  <input
                    id="new-entry-fee"
                    className="input tabular-nums"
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
                    <span id="new-entry-fee-hint" className="text-caption text-muted-foreground">
                      0 for a free event
                    </span>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="new-tables">Tables</label>
                  <input
                    id="new-tables"
                    className="input tabular-nums"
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
                <p className="text-small font-semibold text-status-danger" role="alert">
                  {problem}
                </p>
              )}
              <Button type="submit" className="w-full">
                {kind === "team" ? "Create and open registration" : "Create and add players"}
              </Button>
            </form>
          </div>

          {saved.length > 0 ? (
            <section className="flex min-w-0 flex-col gap-2" aria-labelledby="on-this-device">
              <h2 id="on-this-device" className="m-0 text-caption font-bold uppercase tracking-[0.08em] text-muted-foreground">
                On this device
              </h2>
              <div className="flex flex-col rounded-box border border-solid border-border bg-card">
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
                    <div key={s.id} className="home-row flex min-h-14 items-center gap-3 px-4 py-2">
                      <Link href={s.kind === "team" ? `/team/${s.id}` : `/t/${s.id}`} className="flex min-w-0 flex-1 flex-col gap-0.5 text-foreground no-underline">
                        <strong className="break-words text-body font-semibold">{s.name}</strong>
                        <span className="text-small tabular-nums text-muted-foreground">
                          {s.kind === "team" ? "Team event" : "Lives"}
                          {s.date ? ` · ${formatDate(s.date)}` : ""}
                        </span>
                      </Link>
                      <button
                        className={buttonVariants({ variant: "outline", size: "sm" })}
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
              </div>
            </section>
          ) : (
            hydrated && (
              <section className="flex min-w-0 flex-col gap-2" aria-labelledby="on-this-device">
                <h2 id="on-this-device" className="m-0 text-caption font-bold uppercase tracking-[0.08em] text-muted-foreground">
                  On this device
                </h2>
                <div className="home-empty flex flex-col items-center gap-2 rounded-box border border-solid border-border bg-card px-4 py-8 text-center">
                  <TableOutline className="h-14 w-auto text-border" />
                  <p className="m-0 text-body font-semibold">No events on this device yet</p>
                  <p className="m-0 text-small text-muted-foreground">The ones you create here show up in this list.</p>
                </div>
              </section>
            )
          )}
        </section>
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
    <div className="home-remove flex flex-col gap-3 p-4" role="group" aria-label={`Remove ${entry.name}`} ref={box}>
      <strong tabIndex={-1} ref={title}>
        Remove {entry.name} from this phone?
      </strong>
      {onlyHere ? (
        <p className="text-small font-semibold text-status-danger">
          This event is only on this phone. Removing it here loses it for good.
        </p>
      ) : (
        <p className="text-small text-muted-foreground">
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
