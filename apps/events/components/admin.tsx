"use client";

// The admin pages: /admin/people (find an account, grant or take away
// director, venue_staff or admin, each after a question that says what
// changes), /admin/audit (the audit log, newest first, a page at a time,
// filtered by action and by account) and /admin/halls (find a hall page and
// clear its link to a venue account, after a question). Signed-in admins only:
// everyone else gets the app's not-found page (lib/admin/gate.ts). The steps
// are lib/admin/people.ts, lib/admin/audit.ts and lib/admin/halls.ts; the
// server checks every rule again.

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
import { RemoveLink } from "@/components/remove-link";
import "@/app/admin.css";

const EYEBROW = "Runout admin";

function AdminNav({ here }: { here: "people" | "audit" | "halls" }) {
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
