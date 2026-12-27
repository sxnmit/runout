"use client";

// The admin pages: /admin/people (find an account, grant or take away
// director, venue_staff or admin, each after a question that says what
// changes), /admin/audit (the audit log, newest first, a page at a time,
// filtered by action and by account) and /admin/halls (find a hall page and
// clear its link to a venue account, after a question) and /admin/players
// (likely duplicate player records, a preview of what a merge moves and what
// stops it, then the merge after a question; decision 0052). Signed-in admins only:
// everyone else gets the app's not-found page (lib/admin/gate.ts). The steps
// are lib/admin/people.ts, lib/admin/audit.ts, lib/admin/halls.ts and
// lib/admin/players.ts; the server checks every rule again.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AccountClient } from "@runout/api/account-client";
import { venueClient } from "@runout/api/venue-finder-client";
import NotFound from "@/app/not-found";
import { Page } from "@/components/account";
import { useAccount } from "@/lib/use-account";
import { adminGate } from "@/lib/admin/gate";
import { ROLE_NAMES, START as PEOPLE_START, changesFor, describe, peopleController, shortId, yesLabel, type PeopleView, type RoleChange } from "@/lib/admin/people";
import { START as AUDIT_START, accountFromSearch, actionName, auditController, entryView, linkInEntry, type AuditView } from "@/lib/admin/audit";
import { START as HALLS_START, describeUnlink, hallsController, type HallCalls, type HallsView } from "@/lib/admin/halls";
import { NO_DUPLICATES, START as PLAYERS_START, describeMerge, playersController, type PlayerCalls, type PlayersView } from "@/lib/admin/players";
import type { PlayerCard, PlayerDetail } from "@runout/api/account-contract";
import { DUPLICATE_REASONS, MERGE_WORDS, accountLinkWords, clashWords, moveLines } from "@runout/domain/player-merge";
import { RemoveLink } from "@/components/remove-link";
import "@/app/admin.css";

const EYEBROW = "Runout admin";

function AdminNav({ here }: { here: "people" | "audit" | "halls" | "players" }) {
  return (
    <nav className="admin-nav" aria-label="Admin pages">
      <Link href="/admin/people" aria-current={here === "people" ? "page" : undefined}>
        People and roles
      </Link>
      <Link href="/admin/audit" aria-current={here === "audit" ? "page" : undefined}>
        Audit log
      </Link>
      <Link href="/admin/halls" aria-current={here === "halls" ? "page" : undefined}>
        Hall pages
      </Link>
      <Link href="/admin/players" aria-current={here === "players" ? "page" : undefined}>
        Duplicate players
      </Link>
    </nav>
  );
}

const joined = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("en-CA", { dateStyle: "medium" }).format(d);
};

const ROLE_TAGS: Record<string, string> = { player: "Player", director: "Director", venue_staff: "Venue staff", admin: "Admin" };

function PeopleScreen({ client, self, onLostAdmin }: { client: AccountClient; self: string; onLostAdmin: () => unknown }) {
  const [view, setView] = useState<PeopleView>(PEOPLE_START);
  const [words, setWords] = useState("");
  // After removing their own admin role, the account is read again, so the gate closes these pages at once.
  const ctl = useMemo(() => peopleController(client, setView, PEOPLE_START, { self, lostAdmin: onLostAdmin }), [client, self, onLostAdmin]);
  const yes = useRef<HTMLButtonElement | null>(null);
  const note = useRef<HTMLParagraphElement | null>(null);
  const openers = useRef(new Map<string, HTMLButtonElement>());
  const back = useRef<string | null>(null);
  const asking = view.asking;
  const noteText = view.note?.text ?? null;

  // The question takes focus as it opens; a cancel puts focus back on the button that opened it; a sent change on its result.
  useEffect(() => {
    if (asking) yes.current?.focus();
    else if (back.current) {
      openers.current.get(back.current)?.focus();
      back.current = null;
    }
  }, [asking]);
  useEffect(() => {
    if (noteText) note.current?.focus();
  }, [noteText]);

  const key = (c: { userId: string; role: string }) => `${c.userId}:${c.role}`;
  const busy = view.busy;

  return (
    <Page eyebrow={EYEBROW} title="People and roles">
      <AdminNav here="people" />
      <form
        className="card stack"
        role="search"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void ctl.search(words);
        }}
      >
        <label className="field">
          <span>Display name, or whole email address</span>
          <input className="input" type="search" value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <button className="btn primary" type="submit" disabled={busy || words.trim().length < 2}>
          {busy && !asking ? "Looking" : "Find"}
        </button>
        <p className="small muted">An email finds an account only when it&apos;s the whole address. Emails never show here.</p>
      </form>

      {view.note && (
        <p className={view.note.kind === "error" ? "banner admin-note admin-warn" : "banner admin-note"} role={view.note.kind === "error" ? "alert" : "status"} ref={note} tabIndex={-1}>
          {view.note.text}
        </p>
      )}

      {view.found && view.found.length > 0 && (
        <ul className="list admin-people" aria-label="Accounts found">
          {view.found.map((a) => (
            <li key={a.userId} className="card stack admin-person">
              <div className="account-row">
                <h2 className="account-h2">
                  {a.displayName}
                  {a.userId === self && <span className="tag"> (you)</span>}
                </h2>
                <Link className="small" href={`/admin/audit?account=${a.userId}`}>
                  Log entries
                </Link>
              </div>
              <p className="small muted">
                Account {shortId(a.userId)} · joined {joined(a.createdAt)} · found by {a.matchedBy === "email" ? "email" : "name"}
              </p>
              <p className="admin-roles" aria-label="Roles">
                {a.roles.map((r) => (
                  <span key={r} className={r === "admin" ? "tag win" : r === "player" ? "tag" : "tag ok"}>
                    {ROLE_TAGS[r] ?? r}
                  </span>
                ))}
              </p>
              <div className="btn-row">
                {changesFor(a).map((c) => {
                  const change: RoleChange = { userId: a.userId, name: a.displayName, role: c.role, grant: c.grant };
                  const label = `${c.grant ? "Make" : "Remove"} ${ROLE_NAMES[c.role]}`;
                  // Grant and remove look different: remove uses the app's destructive style.
                  return (
                    <button
                      key={c.role}
                      className={c.grant ? "btn small" : "btn small danger"}
                      type="button"
                      aria-label={`${label}: ${a.displayName}`}
                      disabled={busy || asking !== null}
                      ref={(el) => {
                        if (el) openers.current.set(key(change), el);
                        else openers.current.delete(key(change));
                      }}
                      onClick={() => ctl.ask(change)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {asking && asking.userId === a.userId && (
                <div className="admin-confirm stack" role="alertdialog" aria-labelledby={`ask-${a.userId}`}>
                  <p id={`ask-${a.userId}`}>{describe(asking, self)}</p>
                  <div className="btn-row">
                    <button ref={yes} className={asking.grant ? "btn primary small" : "btn danger small"} type="button" disabled={busy} onClick={() => void ctl.confirm()}>
                      {busy ? "Saving" : yesLabel(asking)}
                    </button>
                    <button
                      className="btn small"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        back.current = key(asking);
                        ctl.cancel();
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function AuditScreen({ client }: { client: AccountClient }) {
  const [view, setView] = useState<AuditView>(AUDIT_START);
  const ctl = useMemo(() => auditController(client, setView), [client]);
  const list = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    // After the first paint: the account filter comes from the address (?account=<id>, from /admin/people).
    const t = setTimeout(() => {
      const id = accountFromSearch(window.location.search);
      void (id ? ctl.setAccount({ id, label: `Account ${shortId(id)}` }) : ctl.load());
    }, 0);
    return () => clearTimeout(t);
  }, [ctl]);

  const pick = (id: string | null, label: string) => {
    if (!id) return;
    void ctl.setAccount({ id, label });
    list.current?.focus();
  };

  return (
    <Page eyebrow={EYEBROW} title="Audit log">
      <AdminNav here="audit" />
      <section className="card stack" aria-label="Filters">
        <label className="field">
          <span>Action</span>
          <select className="input" value={view.action ?? ""} disabled={view.busy && !view.loaded} onChange={(e) => void ctl.setAction(e.target.value || null)}>
            <option value="">All actions</option>
            {view.actions.map((a) => (
              <option key={a} value={a}>
                {actionName(a)}
              </option>
            ))}
          </select>
        </label>
        {view.account ? (
          <div className="account-row">
            <span>
              Only entries for <strong>{view.account.label}</strong>
            </span>
            <button className="btn small" type="button" onClick={() => void ctl.setAccount(null)}>
              Show everyone
            </button>
          </div>
        ) : (
          <p className="small muted">To see one account&apos;s entries, choose their name in an entry below, or open Log entries on People and roles.</p>
        )}
      </section>

      {view.error && (
        <p className="banner admin-warn" role="alert">
          {view.error}
        </p>
      )}

      <h2 className="account-h2 admin-list-h" ref={list} tabIndex={-1}>
        {view.loaded ? (view.entries.length ? `Newest first (${view.entries.length}${view.nextBefore !== null ? "+" : ""})` : "No entries match") : "Loading"}
      </h2>
      {view.entries.length > 0 && (
        <ol className="list admin-log" aria-label="Audit entries">
          {view.entries.map((e) => {
            const v = entryView(e);
            return (
              <li key={e.id} className="card stack admin-entry">
                <div className="account-row">
                  <strong>{v.what}</strong>
                  <time className="small muted" dateTime={v.at}>
                    {v.when}
                  </time>
                </div>
                <p className="small admin-who">
                  By{" "}
                  {e.actor ? (
                    <button className="admin-person-btn" type="button" aria-label={`Show only entries for ${v.who}`} onClick={() => pick(e.actor, v.who)}>
                      {v.who}
                    </button>
                  ) : (
                    v.who
                  )}
                  {v.whom && e.subject && e.subject !== e.actor && (
                    <>
                      {" "}to{" "}
                      <button className="admin-person-btn" type="button" aria-label={`Show only entries for ${v.whom}`} onClick={() => pick(e.subject, v.whom ?? "")}>
                        {v.whom}
                      </button>
                    </>
                  )}
                  {v.whom && e.subject === e.actor && " (their own account)"}
                </p>
                {v.details.length > 0 && <p className="small muted admin-detail">{v.details.join(" · ")}</p>}
                {linkInEntry(e) && <RemoveLink client={client} link={linkInEntry(e)!} />}
              </li>
            );
          })}
        </ol>
      )}
      {view.nextBefore !== null && (
        <button className="btn" type="button" disabled={view.busy} onClick={() => void ctl.more()}>
          {view.busy ? "Loading" : "Show older entries"}
        </button>
      )}
    </Page>
  );
}

function HallsScreen({ calls }: { calls: HallCalls }) {
  const [view, setView] = useState<HallsView>(HALLS_START);
  const [words, setWords] = useState("");
  const ctl = useMemo(() => hallsController(calls, setView), [calls]);
  const yes = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const note = useRef<HTMLParagraphElement | null>(null);
  const noteText = view.note?.text ?? null;
  const hall = view.found;

  // The question takes focus as it opens; a cancel puts focus back on Clear the link.
  useEffect(() => {
    if (view.asking) yes.current?.focus();
    else opener.current?.focus();
  }, [view.asking]);
  useEffect(() => {
    if (noteText) note.current?.focus();
  }, [noteText]);

  return (
    <Page eyebrow={EYEBROW} title="Hall pages">
      <AdminNav here="halls" />
      <form
        className="card stack"
        role="search"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void ctl.find(words);
        }}
      >
        <label className="field">
          <span>Hall page link or id</span>
          <input className="input" type="search" value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <button className="btn primary" type="submit" disabled={view.busy || words.trim().length === 0}>
          {view.busy && !view.asking ? "Looking" : "Find"}
        </button>
        <p className="small muted">Use this when a hall page is linked to the wrong venue account and its owners can&apos;t clear it themselves.</p>
      </form>

      {view.note && (
        <p className={view.note.kind === "error" ? "banner admin-note admin-warn" : "banner admin-note"} role={view.note.kind === "error" ? "alert" : "status"} ref={note} tabIndex={-1}>
          {view.note.text}
        </p>
      )}

      {hall && (
        <section className="card stack admin-person" aria-label="Hall page found">
          <div className="account-row">
            <h2 className="account-h2">
              {hall.name}
              {hall.hidden && <span className="tag"> (hidden)</span>}
            </h2>
            <Link className="small" href={`/venues/${hall.id}`}>
              Open the page
            </Link>
          </div>
          <p className="small muted">
            {hall.city ? `${hall.city} · ` : ""}
            {hall.venueAccountId ? `Linked to venue account ${hall.venueAccountId}` : "Not linked to a venue account"}
          </p>
          {hall.venueAccountId && !view.asking && (
            <div className="btn-row">
              <button className="btn small danger" type="button" ref={opener} disabled={view.busy} onClick={() => ctl.ask()}>
                Clear the link
              </button>
            </div>
          )}
          {view.asking && hall.venueAccountId && (
            <div className="admin-confirm stack" role="alertdialog" aria-labelledby="unlink-ask">
              <p id="unlink-ask">{describeUnlink(hall)}</p>
              <div className="btn-row">
                <button ref={yes} className="btn danger small" type="button" disabled={view.busy} onClick={() => void ctl.confirm()}>
                  {view.busy ? "Clearing" : "Yes, clear the link"}
                </button>
                <button className="btn small" type="button" disabled={view.busy} onClick={() => ctl.cancel()}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </Page>
  );
}

const KIND_TAGS: Record<PlayerCard["kind"], string> = { "signed-up": "Signed up", "typed-in": "Typed in by a director" };

const eventLine = (e: { name: string; date: string } | null) => (e ? `${e.name || "An event"}${e.date ? ` (${e.date})` : ""}` : "no events");

/** One record's line in a list: what it is and how much it holds, never a contact detail. */
function cardFacts(c: PlayerCard): string {
  return [KIND_TAGS[c.kind], `${c.signups} ${c.signups === 1 ? "sign-up" : "sign-ups"}`, `last: ${eventLine(c.lastEvent)}`, c.linked ? "linked to an account" : null]
    .filter(Boolean)
    .join(" · ");
}

function PlayerRow({ card, picked, disabled, onPick }: { card: PlayerCard; picked: boolean; disabled: boolean; onPick: () => unknown }) {
  return (
    <li className="admin-player-row">
      <div className="admin-player-text">
        <strong>{card.name}</strong>
        <span className="small muted">
          {cardFacts(card)} · since {joined(card.createdAt)}
        </span>
      </div>
      <button className="btn small" type="button" disabled={disabled || picked} aria-label={`Pick ${card.name}, ${cardFacts(card)}`} onClick={() => onPick()}>
        {picked ? "Picked" : "Pick"}
      </button>
    </li>
  );
}

/** One side of the preview: the record that stays, or the one merged into it. */
function RecordSide({ title, p, stays }: { title: string; p: PlayerDetail; stays: boolean }) {
  return (
    <section className={stays ? "card stack admin-side admin-side-keep" : "card stack admin-side"} aria-label={`${title}: ${p.name}`}>
      <p className="small admin-side-title">{title}</p>
      <h3 className="account-h2">{p.name}</h3>
      <p className="admin-roles">
        <span className={p.kind === "signed-up" ? "tag ok" : "tag"}>{KIND_TAGS[p.kind]}</span>
        <span className="tag">{p.publicRankings ? "On public rankings" : "Hidden from rankings"}</span>
      </p>
      <p className="small muted">
        Record {shortId(p.id)} · since {joined(p.createdAt)}
        {p.account ? ` · linked to ${p.account.displayName}` : " · no account"}
      </p>
      <dl className="admin-counts">
        <div>
          <dt>Sign-ups</dt>
          <dd>{p.signups}</dd>
        </div>
        <div>
          <dt>Match results</dt>
          <dd>{p.matches}</dd>
        </div>
        <div>
          <dt>Rated matches</dt>
          <dd>{p.ratedMatches}</dd>
        </div>
        <div>
          <dt>League teams</dt>
          <dd>{p.leagueTeams}</dd>
        </div>
      </dl>
      {p.events.length > 0 && (
        <ul className="admin-events small" aria-label={`${p.name}'s newest events`}>
          {p.events.map((e) => (
            <li key={e.eventId}>
              {eventLine(e)}
              <span className="muted"> · {e.how === "signup" ? "signed up" : "typed in"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PlayersScreen({ calls }: { calls: PlayerCalls }) {
  const [view, setView] = useState<PlayersView>(PLAYERS_START);
  const [words, setWords] = useState("");
  const ctl = useMemo(() => playersController(calls, setView), [calls]);
  const yes = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const note = useRef<HTMLParagraphElement | null>(null);
  const noteText = view.note?.text ?? null;
  const p = view.preview;
  const pickedIds = new Set(view.picked.map((c) => c.id));
  const locked = view.busy && view.asking;

  useEffect(() => {
    void ctl.load();
  }, [ctl]);
  // The question takes focus as it opens; a cancel puts focus back on Merge.
  useEffect(() => {
    if (view.asking) yes.current?.focus();
    else opener.current?.focus();
  }, [view.asking]);
  useEffect(() => {
    if (noteText) note.current?.focus();
  }, [noteText]);

  return (
    <Page eyebrow={EYEBROW} title="Duplicate players">
      <AdminNav here="players" />
      <form
        className="card stack"
        role="search"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void ctl.search(words);
        }}
      >
        <label className="field">
          <span>Player name, or their rankings link</span>
          <input className="input" type="search" value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <button className="btn primary" type="submit" disabled={words.trim().length < 2}>
          Find
        </button>
        <p className="small muted">Pick two records of the same person to see what a merge would move. Phones, emails and ratings never show here.</p>
      </form>

      {view.note && (
        <p className={view.note.kind === "error" ? "banner admin-note admin-warn" : "banner admin-note"} role={view.note.kind === "error" ? "alert" : "status"} ref={note} tabIndex={-1}>
          {view.note.text}
        </p>
      )}

      {view.found && view.found.length > 0 && (
        <section className="card stack" aria-label="Records found">
          <h2 className="account-h2">Records found</h2>
          <ul className="list admin-player-list">
            {view.found.map((c) => (
              <PlayerRow key={c.id} card={c} picked={pickedIds.has(c.id)} disabled={locked} onPick={() => ctl.pick(c)} />
            ))}
          </ul>
        </section>
      )}

      {view.picked.length > 0 && (
        <section className="card stack admin-compare" aria-label="Compare two records">
          <div className="account-row">
            <h2 className="account-h2">Compare</h2>
            {view.picked.length === 1 && <span className="small muted">Pick one more record</span>}
            {view.picked.length === 2 && !p && view.busy && <span className="small muted">Reading</span>}
          </div>
          <p className="admin-roles">
            {view.picked.map((c) => (
              <button key={c.id} className="btn small" type="button" disabled={locked} aria-label={`Take ${c.name} out of the comparison`} onClick={() => ctl.unpick(c)}>
                {c.name} ✕
              </button>
            ))}
          </p>
          {p && (
            <>
              <div className="admin-sides">
                <RecordSide title="Stays" p={p.keep} stays />
                <RecordSide title="Merged into it" p={p.drop} stays={false} />
              </div>
              <p className="small muted">
                {p.keep.kind === "signed-up" && p.drop.kind === "typed-in"
                  ? "The signed-up record stays: its name is the one the player typed."
                  : "The older record stays, with its name."}
              </p>
              {p.clashes.length > 0 ? (
                <div className="banner admin-warn stack" role="alert">
                  <strong>These can&apos;t be merged yet</strong>
                  <ul className="admin-clashes">
                    {p.clashes.map((c, i) => (
                      <li key={i}>{clashWords(c)}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="stack admin-moves">
                  <h3 className="account-h2">What the merge does</h3>
                  <ul className="admin-move-list">
                    {moveLines(p.moves).map((line) => (
                      <li key={line}>Moves {line}</li>
                    ))}
                    {moveLines(p.moves).length === 0 && <li>Nothing to move: the merged record holds no sign-ups or results.</li>}
                    {p.moves.ratedMatches > 0 && <li>{MERGE_WORDS.ratingAgain}</li>}
                    <li>{accountLinkWords(p.moves.accountLink, p.drop.account?.displayName ?? null)}</li>
                    <li>
                      {p.moves.publicAfter
                        ? "Stays on public rankings (both records said yes)."
                        : "Hidden from public rankings unless the player turns it on (only both saying yes keeps it public)."}
                    </li>
                    {p.moves.claimCodesCancelled > 0 && <li>Cancels {p.moves.claimCodesCancelled === 1 ? "a live claim code" : `${p.moves.claimCodesCancelled} live claim codes`}.</li>}
                    {p.moves.keptLeavesEvent && <li>The record that stays no longer belongs to one event, so a director can&apos;t hand it over with a claim code after this.</li>}
                    <li>Old links to {p.drop.name}&apos;s rankings page open {p.keep.name}&apos;s.</li>
                  </ul>
                  {!view.asking && (
                    <div className="btn-row">
                      <button className="btn primary" type="button" ref={opener} disabled={view.busy} onClick={() => ctl.ask()}>
                        Merge these records
                      </button>
                    </div>
                  )}
                  {view.asking && (
                    <div className="admin-confirm stack" role="alertdialog" aria-labelledby="merge-ask">
                      <p id="merge-ask">{describeMerge(p)}</p>
                      <div className="btn-row">
                        <button ref={yes} className="btn danger small" type="button" disabled={view.busy} onClick={() => void ctl.confirm()}>
                          {view.busy ? "Merging" : "Yes, merge them"}
                        </button>
                        <button className="btn small" type="button" disabled={view.busy} onClick={() => ctl.cancel()}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <h2 className="account-h2 admin-list-h">{view.loaded ? (view.groups.length ? `Likely duplicates (${view.groups.length})` : NO_DUPLICATES) : "Looking for likely duplicates"}</h2>
      {view.groups.length > 0 && (
        <ol className="list admin-people" aria-label="Likely duplicates">
          {view.groups.map((g) => (
            <li key={`${g.reason}:${g.records.map((r) => r.id).join(",")}`} className="card stack admin-person">
              <div className="account-row">
                <span className={g.reason === "same-name" ? "tag" : "tag ok"}>{DUPLICATE_REASONS[g.reason]}</span>
                {g.records.length === 2 && (
                  <button className="btn small" type="button" disabled={locked} aria-label={`Compare ${g.records[0].name} and ${g.records[1].name}`} onClick={() => ctl.compare(g.records[0], g.records[1])}>
                    Compare these two
                  </button>
                )}
              </div>
              <ul className="list admin-player-list">
                {g.records.map((c) => (
                  <PlayerRow key={c.id} card={c} picked={pickedIds.has(c.id)} disabled={locked} onPick={() => ctl.pick(c)} />
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}

export function AdminPlayers() {
  const { state } = useAccount();
  const gate = adminGate(state);
  // Every call sends the admin's own token; the server checks the admin role again on each.
  const calls = useMemo<PlayerCalls | null>(() => {
    if (state.kind !== "ready") return null;
    const c = state.client;
    return { playerDuplicates: c.playerDuplicates, findPlayers: c.findPlayers, previewMerge: c.previewMerge, mergePlayers: c.mergePlayers };
  }, [state]);
  if (gate === "wait") return <main className="app" aria-busy="true" />;
  if (gate === "not-found" || !calls) return <NotFound />;
  return <PlayersScreen calls={calls} />;
}

export function AdminHalls() {
  const { state } = useAccount();
  const gate = adminGate(state);
  // Both calls send the admin's own token; the server checks the admin role again on each.
  const calls = useMemo<HallCalls | null>(() => {
    if (state.kind !== "ready") return null;
    const venues = venueClient(state.token);
    return { get: venues.get, unlinkHallAccount: state.client.unlinkHallAccount };
  }, [state]);
  if (gate === "wait") return <main className="app" aria-busy="true" />;
  if (gate === "not-found" || !calls) return <NotFound />;
  return <HallsScreen calls={calls} />;
}

export function AdminPeople() {
  const { state, reload } = useAccount();
  const gate = adminGate(state);
  if (gate === "wait") return <main className="app" aria-busy="true" />;
  if (gate === "not-found" || state.kind !== "ready") return <NotFound />;
  return <PeopleScreen client={state.client} self={state.account.userId} onLostAdmin={reload} />;
}

export function AdminAudit() {
  const { state } = useAccount();
  const gate = adminGate(state);
  if (gate === "wait") return <main className="app" aria-busy="true" />;
  if (gate === "not-found" || state.kind !== "ready") return <NotFound />;
  return <AuditScreen client={state.client} />;
}
