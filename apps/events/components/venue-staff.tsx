"use client";

// Venue staff pages, under the account (same sign-in):
//   /account/venues             your venues and your role at each; make a venue
//   /account/venues/[venueId]   the staff; an owner invites by email, sees and
//                               cancels open invites, changes roles, removes people
//   /venue-invite#<token>       an invite link: see the venue and role, accept
// Nothing is emailed: the owner copies the invite link the server shows once
// and sends it themselves. Rules are @runout/domain/venue-access; the server
// checks them again (packages/api venue routes).

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ROLE_HELP, ROLE_LABELS, VENUE_ROLES, inviteLink, lastOwnerRefusal, type InviteToken, type VenueRole } from "@runout/domain/venue-access";
import type { MyVenuesReply, PeekInviteReply, StaffListReply } from "@runout/api/contract";
import { venueStaffClient, type VenueStaffClient } from "@runout/api/venue-staff-client";
import { useAccount, type AccountState } from "@/lib/use-account";
import { dropInvite, inviteFrom, keepInvite } from "@/lib/venue-invite";
import { mayUseRankingsDesk, rankingsDeskPath, staffRankingsLinks } from "@/lib/venue-rankings";
import { HallRequests } from "@/components/hall-requests";
import { DeleteVenue } from "@/components/venue-delete";
import { OFF, Page } from "./account";
import { ONLY_OWNER, VENUE_DELETE_WORDS } from "@runout/domain/venue-close";
import "@/app/account.css";

type Ready = Extract<AccountState, { kind: "ready" }>;

/** The account states every venue page answers the same way; children only once there's an account. */
function SignedIn({ eyebrow, title, children }: { eyebrow: string; title: string; children: (s: Ready) => React.ReactNode }) {
  const { state, reload } = useAccount();
  switch (state.kind) {
    case "off":
      return <Page eyebrow={eyebrow} title={title}><p className="muted">{OFF}</p></Page>;
    case "loading":
      return <Page eyebrow={eyebrow} title={title}><p className="empty">Loading</p></Page>;
    case "signed-out":
      return (
        <Page eyebrow={eyebrow} title={title}>
          <div className="card stack">
            <p>Sign in to manage your venue&apos;s staff.</p>
            <Link className="btn primary" href="/account/sign-in">Sign in</Link>
          </div>
        </Page>
      );
    case "error":
      return (
        <Page eyebrow={eyebrow} title={title}>
          <p className="banner" role="alert">{state.message}</p>
          <button className="btn" onClick={() => void reload()}>Try again</button>
        </Page>
      );
    case "new":
      return (
        <Page eyebrow={eyebrow} title={title}>
          <div className="card stack">
            <p>Finish your account first, then come back here.</p>
            <Link className="btn primary" href="/account">Finish your account</Link>
          </div>
        </Page>
      );
    case "ready":
      return <Page eyebrow={eyebrow} title={title}>{children(state)}</Page>;
  }
}

const roleLabel = (r: VenueRole) => ROLE_LABELS[r];
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// ---------------------------------------------------------------------------
// Your venues
// ---------------------------------------------------------------------------

/** One client per sign-in token, so effects that read with it don't run again on every render. */
const useClient = (token: string): VenueStaffClient => useMemo(() => venueStaffClient(token), [token]);

function MyVenues({ token }: { token: string }) {
  const client = useClient(token);
  const [venues, setVenues] = useState<MyVenuesReply["venues"] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let live = true;
    void client.myVenues().then((r) => {
      if (!live) return;
      if (r.ok) setVenues(r.data.venues);
      else setProblem(r.code === "use-legacy" ? "Venue staff isn't switched on here yet." : r.message);
    });
    return () => {
      live = false;
    };
  }, [client]);
  const [deleted, setDeleted] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDeleted(new URLSearchParams(window.location.search).get("deleted")), 0);
    return () => clearTimeout(t);
  }, []);

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Toronto";
    const made = await client.createVenue(name, timezone);
    setBusy(false);
    if (!made.ok) return setProblem(made.message);
    router.push(`/account/venues/${made.data.venue.id}`);
  };

  return (
    <>
      {deleted && <p className="banner" role="status">{VENUE_DELETE_WORDS.done(deleted)}</p>}
      {problem && <p className="banner" role="alert">{problem}</p>}
      <section className="card stack" aria-labelledby="venues-h">
        <h2 id="venues-h" className="account-h2">Venues you work at</h2>
        {venues === null ? (
          <p className="empty">Loading</p>
        ) : venues.length === 0 ? (
          <p className="small muted">None yet. Make your venue below, or open the invite link a venue sent you.</p>
        ) : (
          <ul className="list">
            {venues.map((v) => (
              <li key={v.venueId} className="person account-row">
                <Link href={`/account/venues/${v.venueId}`}>{v.name}</Link>
                <span className="small muted">
                  {roleLabel(v.role)}
                  {mayUseRankingsDesk(v.role) && (
                    <>
                      {" · "}
                      <Link href={rankingsDeskPath(v.venueId)} aria-label={`Rankings desk for ${v.name}`}>
                        Rankings desk
                      </Link>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form className="card stack" onSubmit={(e) => void make(e)}>
        <h2 className="account-h2">Make a venue</h2>
        <p className="small muted">You&apos;ll be its owner, and can invite your staff next.</p>
        <label className="field">
          <span>Venue name</span>
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn primary" type="submit" disabled={busy || !name.trim()}>
          Make venue
        </button>
      </form>
      <Link className="small" href="/account">Back to your account</Link>
    </>
  );
}

export function VenuesHome() {
  return <SignedIn eyebrow="Runout account" title="Your venues">{(s) => <MyVenues token={s.token} />}</SignedIn>;
}

// ---------------------------------------------------------------------------
// A venue's staff
// ---------------------------------------------------------------------------

type Shown = { email: string | null; link: string; expiresAt: string };

function Staff({ token, venueId }: { token: string; venueId: string }) {
  const client = useClient(token);
  const router = useRouter();
  const [view, setView] = useState<StaffListReply | null>(null);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<VenueRole>("staff");
  const [shown, setShown] = useState<Shown | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await client.staff(venueId);
    if (r.ok) setView(r.data);
    else setProblem({ message: r.code === "use-legacy" ? "Venue staff isn't switched on here yet." : r.message, field: null });
  }, [client, venueId]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (shown) linkRef.current?.focus();
  }, [shown]);

  const act = async <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; message: string; field: string | null }>, done?: (d: T) => void, reload = true) => {
    setBusy(true);
    setProblem(null);
    setNote(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) {
      setProblem({ message: r.message, field: r.field });
      return false;
    }
    done?.(r.data);
    if (reload) await load();
    return true;
  };

  if (!view) return problem ? <p className="banner" role="alert">{problem.message}</p> : <p className="empty">Loading</p>;
  const owner = view.role === "owner";
  const owners = view.staff.filter((m) => m.role === "owner").length;

  const sendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    void act(
      () => client.invite(venueId, email, role),
      (d) => {
        setShown({ email: d.email ?? null, link: inviteLink(window.location.origin, d.token), expiresAt: d.expiresAt });
        setEmail("");
      },
    );
  };

  const copy = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.link);
      setNote("Link copied. Send it to them yourself, by text or email.");
    } catch {
      linkRef.current?.select();
      setNote("Select the link and copy it.");
    }
  };

  return (
    <>
      <p className="small muted">You&apos;re {view.role === "owner" ? "an owner" : view.role === "manager" ? "a manager" : "on the staff"} here.</p>
      {problem && problem.field !== "email" && <p className="banner" role="alert">{problem.message}</p>}
      <div className="sr-only" aria-live="polite">{note ?? ""}</div>
      {note && <p className="banner" role="status">{note}</p>}

      {owner && owners === 1 && <p className="small muted">{ONLY_OWNER}</p>}
      <section className="card stack" aria-labelledby="staff-h">
        <h2 id="staff-h" className="account-h2">Staff</h2>
        <ul className="list">
          {view.staff.map((m) => {
            const who = m.displayName ?? m.email ?? "Someone without an account name";
            const lastOwner = lastOwnerRefusal(m.role, null, owners) !== null;
            return (
              <li key={m.userId} className="person stack venue-member">
                <div className="account-row">
                  <span>
                    {who}
                    {m.you && <span className="small muted"> (you)</span>}
                    {m.email && m.displayName && <span className="small muted venue-email">{m.email}</span>}
                  </span>
                  {!owner && <span className="small muted">{roleLabel(m.role)}</span>}
                </div>
                {owner && (
                  <div className="account-row">
                    <label className="field venue-role">
                      <span className="sr-only">Role for {who}</span>
                      <select
                        className="input"
                        value={m.role}
                        disabled={busy}
                        onChange={(e) => {
                          const to = e.target.value as VenueRole;
                          const last = lastOwnerRefusal(m.role, to, owners);
                          if (last) return setProblem({ message: last, field: null });
                          void act(() => client.setRole(venueId, m.userId, to), () => setNote(`${who} is now ${roleLabel(to).toLowerCase()}.`));
                        }}
                      >
                        {VENUE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {roleLabel(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {removing === m.userId ? (
                      <span className="btn-row">
                        <button
                          className="btn small danger"
                          disabled={busy}
                          onClick={() =>
                            void act(
                              () => client.remove(venueId, m.userId),
                              () => {
                                setRemoving(null);
                                if (m.you) router.push("/account/venues");
                                else setNote(`${who} is off the staff.`);
                              },
                              !m.you,
                            )
                          }
                        >
                          {m.you ? "Leave venue" : "Remove"}
                        </button>
                        <button className="btn small" disabled={busy} onClick={() => setRemoving(null)}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button className="btn small" disabled={busy || lastOwner} title={lastOwner ? "A venue needs at least one owner." : undefined} onClick={() => setRemoving(m.userId)}>
                        {m.you ? "Leave" : "Remove"}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {owner && <p className="small muted">{VENUE_ROLES.map((r) => `${roleLabel(r)}: ${ROLE_HELP[r]}.`).join(" ")}</p>}
      </section>

      {owner && (
        <form className="card stack" onSubmit={sendInvite} aria-labelledby="invite-h">
          <h2 id="invite-h" className="account-h2">Invite someone</h2>
          <p className="small muted">They need a Runout account with this email to join. Nothing is emailed: you&apos;ll get a link to send them.</p>
          <label className="field">
            <span>Their email</span>
            <input
              className="input"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={problem?.field === "email"}
              aria-describedby={problem?.field === "email" ? "invite-email-error" : undefined}
            />
          </label>
          {problem?.field === "email" && (
            <p id="invite-email-error" className="field-error" role="alert">
              {problem.message}
            </p>
          )}
          <label className="field">
            <span>Role</span>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as VenueRole)}>
              {VENUE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" type="submit" disabled={busy || !email.trim()}>
            Make invite link
          </button>
          {shown && (
            <div className="stack venue-link" role="group" aria-label="Invite link">
              <p className="small">
                Link for {shown.email ?? "anyone"}. It works once, until {dateLabel(shown.expiresAt)}. You won&apos;t see it again: if it&apos;s lost, cancel the invite and make a new one.
              </p>
              <input ref={linkRef} className="input" readOnly value={shown.link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
              <button type="button" className="btn" onClick={() => void copy()}>
                Copy link
              </button>
            </div>
          )}
        </form>
      )}

      {owner && view.invites.length > 0 && (
        <section className="card stack" aria-labelledby="invites-h">
          <h2 id="invites-h" className="account-h2">Open invites</h2>
          <ul className="list">
            {view.invites.map((i) => (
              <li key={i.inviteId} className="person account-row">
                <span>
                  {i.email ?? "Link for anyone"} <span className="small muted">· {roleLabel(i.role)} · {i.expired ? "expired" : `until ${dateLabel(i.expiresAt)}`}</span>
                </span>
                <button className="btn small" disabled={busy} onClick={() => void act(() => client.cancelInvite(venueId, i.inviteId), () => setNote("Invite cancelled. Its link no longer works."))}>
                  {i.expired ? "Clear" : "Cancel"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(view.role === "owner" || view.role === "manager") && <HallRequests venueId={venueId} token={token} hallName="this hall" quietWhenEmpty />}
      {owner && <DeleteVenue token={token} venueId={venueId} />}
      <Link className="small" href={`/memberships/manage/${venueId}`}>Memberships at this venue</Link>
      {staffRankingsLinks(venueId, view.role).map((l) => (
        <Link key={l.href} className="small" href={l.href}>
          {l.label}
        </Link>
      ))}
      <Link className="small" href="/account/venues">All your venues</Link>
    </>
  );
}

export function VenueStaffPage() {
  const params = useParams<{ venueId: string }>();
  const venueId = typeof params.venueId === "string" ? params.venueId : "";
  return <SignedIn eyebrow="Venue" title="Staff">{(s) => <Staff token={s.token} venueId={venueId} />}</SignedIn>;
}

// ---------------------------------------------------------------------------
// Accepting an invite
// ---------------------------------------------------------------------------

function Accept({ authToken, token, email }: { authToken: string; token: InviteToken; email: string }) {
  const client = useClient(authToken);
  const [peek, setPeek] = useState<PeekInviteReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void client.peek(token).then((r) => {
      if (!live) return;
      if (r.ok) setPeek(r.data);
      else setProblem(r.message);
    });
    return () => {
      live = false;
    };
  }, [client, token]);

  const accept = async () => {
    setBusy(true);
    setProblem(null);
    const r = await client.accept(token);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    dropInvite(window.localStorage);
    setJoined(r.data.venueId);
  };

  if (joined) {
    return (
      <div className="card stack" role="status">
        <p>You&apos;re on the staff{peek && peek.state !== "not-valid" ? ` at ${peek.venueName}` : ""}.</p>
        <Link className="btn primary" href={`/account/venues/${joined}`}>See the staff</Link>
      </div>
    );
  }
  if (problem) return <p className="banner" role="alert">{problem}</p>;
  if (!peek) return <p className="empty">Loading</p>;
  if (peek.state === "not-valid") return <p className="banner" role="alert">{peek.message}</p>;
  return (
    <div className="card stack">
      <p>
        {peek.venueName} invited you to join as <strong>{roleLabel(peek.role).toLowerCase()}</strong>.
      </p>
      <p className="small muted">{ROLE_HELP[peek.role]}.</p>
      {peek.state === "open" ? (
        <button className="btn primary" disabled={busy} onClick={() => void accept()}>
          Join {peek.venueName}
        </button>
      ) : (
        <p className="banner" role="alert">
          {peek.message}
          {peek.state === "wrong-email" && ` You're signed in as ${email}.`}
        </p>
      )}
    </div>
  );
}

export function InviteAccept() {
  const { state, reload } = useAccount();
  const [token, setToken] = useState<InviteToken | null | undefined>(undefined);

  useEffect(() => {
    const t = setTimeout(() => {
      const found = inviteFrom(window.location.hash, window.localStorage, Date.now());
      if (found) {
        keepInvite(window.localStorage, found, Date.now());
        // The token leaves the address bar (and history) once it's kept.
        if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
      }
      setToken(found);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const title = "Venue invite";
  if (token === undefined || state.kind === "loading") return <Page eyebrow="Runout" title={title}><p className="empty">Loading</p></Page>;
  if (token === null) {
    return (
      <Page eyebrow="Runout" title={title}>
        <p className="banner" role="alert">This invite link is not valid. Ask the venue for a new one.</p>
      </Page>
    );
  }
  switch (state.kind) {
    case "off":
      return <Page eyebrow="Runout" title={title}><p className="muted">{OFF}</p></Page>;
    case "signed-out":
      return (
        <Page eyebrow="Runout" title={title}>
          <div className="card stack">
            <p>Sign in or make an account with the email the invite was sent to. Then come back to this page, or open your account: the invite waits on this device for a day.</p>
            <Link className="btn primary" href="/account/sign-in">Sign in</Link>
            <Link className="btn" href="/account/sign-up">Make an account</Link>
          </div>
        </Page>
      );
    case "error":
      return (
        <Page eyebrow="Runout" title={title}>
          <p className="banner" role="alert">{state.message}</p>
          <button className="btn" onClick={() => void reload()}>Try again</button>
        </Page>
      );
    case "new":
      return (
        <Page eyebrow="Runout" title={title}>
          <div className="card stack">
            <p>Finish your account first. The invite waits on this device.</p>
            <Link className="btn primary" href="/account">Finish your account</Link>
          </div>
        </Page>
      );
    case "ready":
      return (
        <Page eyebrow="Runout" title={title}>
          <Accept authToken={state.token} token={token} email={state.email} />
        </Page>
      );
  }
}
