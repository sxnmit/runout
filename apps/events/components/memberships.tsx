"use client";

// Venue memberships, three screens over @runout/api/membership-client:
//   VenuePlans         /memberships/venue/[venueId]   a venue's plans, open to
//                      anyone; a signed-in player joins one and pays on Stripe
//                      Checkout (test mode only).
//   MyMemberships      /memberships                  the player's own: status,
//                      paid-through date, cancel, resume and remove.
//   ManageMemberships  /memberships/manage/[venueId] the venue's staff: plans
//                      (make, edit, close, reopen) for owners and managers, and
//                      the member list (with cancel) for all staff.
// The rules are the server's; these screens only show its answers.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { SiteHeader } from "@/components/site-nav";
import { INTERVALS, MAX_PLAN_NAME, MEMBERSHIP_STATUSES, type MembershipStatus, type Plan } from "@runout/domain/membership";
import { membershipClient, type MemberRow, type MembershipClient, type MyMembership, type VenueEvent } from "@runout/api/membership-client";
import { centsOf, draftOf, EMPTY_PLAN, planBodyOf, type PlanDraft } from "@runout/api/plan-form";
import { parseDirectorLink } from "@/lib/event-venue";
import { authClient, authEnabled } from "@/lib/auth";
import { useNow } from "@/components/ui";
import { rowView } from "@/lib/membership-row";
import { cleanSearch, counterWord, MAX_SEARCH, searchLine, searchMembers, showsPass } from "@runout/domain/member-check";
import { HallRequests } from "@/components/hall-requests";
import "@/app/memberships.css";

type Session = { kind: "off" } | { kind: "loading" } | { kind: "signed-out" } | { kind: "ready"; token: string };

/** The signed-in user's access token, read again when they sign in or out. */
function useSession(): Session {
  const [session, setSession] = useState<Session>(authEnabled ? { kind: "loading" } : { kind: "off" });
  useEffect(() => {
    const auth = authClient();
    if (!auth) return;
    const read = async () => {
      const { data } = await auth.auth.getSession();
      setSession(data.session ? { kind: "ready", token: data.session.access_token } : { kind: "signed-out" });
    };
    const first = setTimeout(() => void read(), 0);
    const { data } = auth.auth.onAuthStateChange(() => void read());
    return () => {
      clearTimeout(first);
      data.subscription.unsubscribe();
    };
  }, []);
  return session;
}

const tokenOf = (s: Session) => (s.kind === "ready" ? s.token : null);

export const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);

const day = (ms: number | null) => (ms === null ? "" : new Date(ms).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }));

const every = (interval: string) => (interval === "year" ? "a year" : "a month");

export const STATUS_WORDS: Record<MembershipStatus, string> = {
  pending: "Waiting for payment",
  active: "Active",
  cancelling: "Ends at the end of the paid period",
  past_due: "Payment failed, Stripe is retrying",
  cancelled: "Ended",
};

function Page({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="app">
      <SiteHeader />
      <div className="content memberships">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="title memberships-heading" ref={heading} tabIndex={-1}>
            {title}
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}

/** A polite live region that is always in the page, so what it says is read out. */
function Said({ text, alert = false }: { text: string; alert?: boolean }) {
  return (
    <p className={text ? (alert ? "banner" : "muted") : "visually-hidden"} role={alert ? "alert" : "status"} aria-live={alert ? "assertive" : "polite"}>
      {text}
    </p>
  );
}

function SignInFirst({ what }: { what: string }) {
  return (
    <div className="card stack">
      <p>Sign in to {what}.</p>
      <Link className="btn primary" href="/account/sign-in">Sign in</Link>
      <Link className="btn" href="/account/sign-up">Make an account</Link>
    </div>
  );
}

const OFF = "Accounts aren't switched on in this build, so memberships aren't either.";

// The member pass page (components/member-pass.tsx) uses the same frame, sign-in and words.
export { Page as MembershipsPage, Said, SignInFirst, useSession as useMembershipSession, tokenOf, OFF as MEMBERSHIPS_OFF };

// ---------------------------------------------------------------------------
// A venue's plans (public), and joining one
// ---------------------------------------------------------------------------

export function VenuePlans({ venueId }: { venueId: string }) {
  const session = useSession();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [said, setSaid] = useState("");
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void membershipClient(null)
      .plans(venueId)
      .then((r) => {
        if (!live) return;
        if (r.ok) setPlans(r.data.plans);
        else setFailed(r.status === 404 ? "There is no such venue." : r.message);
      });
    return () => {
      live = false;
    };
  }, [venueId]);

  const join = async (plan: Plan) => {
    const token = tokenOf(session);
    if (!token) return;
    setBusy(plan.id);
    setFailed("");
    setSaid("Opening Stripe's payment page (test mode)...");
    const r = await membershipClient(token).join(venueId, plan.id);
    if (r.ok) {
      window.location.assign(r.data.checkoutUrl);
      return;
    }
    setBusy(null);
    setSaid("");
    setFailed(r.message);
  };

  return (
    <Page eyebrow="Memberships" title="Become a member">
      <Said text={failed} alert />
      <Said text={said} />
      {plans === null && !failed && <p className="empty">Loading</p>}
      {plans !== null && plans.length === 0 && <p className="empty">This venue has no membership plans yet.</p>}
      {plans !== null && plans.length > 0 && (
        <ul className="memberships-list" aria-label="Plans">
          {plans.map((p) => (
            <li key={p.id} className="card stack">
              <div className="memberships-row">
                <span className="memberships-h2">{p.name}</span>
                <strong>
                  {money(p.priceCents, p.currency)} {every(p.interval)}
                </strong>
              </div>
              {p.eventDiscountPct > 0 && <p className="muted">{p.eventDiscountPct}% off event entries at this venue.</p>}
              {session.kind === "ready" && (
                <button className="btn primary" disabled={busy !== null} onClick={() => void join(p)}>
                  {busy === p.id ? "Opening..." : `Join ${p.name}`}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {session.kind === "signed-out" && plans !== null && plans.length > 0 && <SignInFirst what="join a plan" />}
      {session.kind === "off" && <p className="muted">{OFF}</p>}
      <p className="muted">Payments run in Stripe test mode: no real card is charged.</p>
      <Link href="/memberships">Your memberships</Link>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// The player's own memberships
// ---------------------------------------------------------------------------

function MyRow({ m, client, onChange, onSay }: { m: MyMembership; client: MembershipClient; onChange: () => void; onSay: (s: string, alert: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"cancel" | "remove" | null>(null);
  const now = useNow();
  const v = rowView(m, now, STATUS_WORDS);
  const live = v.live;
  const act = async (kind: "cancel" | "resume" | "remove") => {
    setBusy(true);
    const r = kind === "cancel" ? await client.cancel(m.id) : kind === "resume" ? await client.resume(m.id) : await client.remove(m.id);
    setBusy(false);
    setConfirm(null);
    if (!r.ok) return onSay(r.message, true);
    onSay(
      kind === "cancel"
        ? v.cancel === "now"
          ? "Cancelled. Stripe stops retrying the payment."
          : `Cancelled. You stay a member until ${day(m.periodEnd)}.`
        : kind === "resume" ? "Resumed. Your membership keeps renewing." : "Removed from your list.",
      false,
    );
    onChange();
  };
  return (
    <li className="card stack">
      <div className="memberships-row">
        <span className="memberships-h2">{m.venueName}</span>
        <span className={`memberships-status ${m.status}`}>{v.label}</span>
      </div>
      <p className="muted">
        {m.planName}
        {m.periodEnd !== null &&
          (m.status === "cancelling"
            ? `, ends ${day(m.cancelAt ?? m.periodEnd)}`
            : live
              ? `, paid through ${day(m.periodEnd)}`
              : v.cancel === "now"
                ? `, paid through ${day(m.periodEnd)}; the renewal payment failed`
                : `, ended ${day(m.periodEnd)}`)}
      </p>
      <div className="memberships-actions">
        {showsPass(m, now) && (
          <Link className="btn primary" href={`/memberships/pass/${encodeURIComponent(m.id)}`}>
            Show member pass
          </Link>
        )}
        {v.resume && (
          <button className="btn" disabled={busy} onClick={() => void act("resume")}>
            Keep my membership
          </button>
        )}
        {v.cancel !== null && confirm !== "cancel" && (
          <button className="btn" disabled={busy} onClick={() => setConfirm("cancel")}>
            Cancel membership
          </button>
        )}
        {confirm === "cancel" && (
          <>
            <span>{v.cancel === "now" ? "End it now? Stripe stops retrying the payment." : `Stop at the end of the paid period (${day(m.periodEnd)})?`}</span>
            <button className="btn danger" disabled={busy} onClick={() => void act("cancel")}>
              Yes, cancel
            </button>
            <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
              No
            </button>
          </>
        )}
        {v.remove && confirm !== "remove" && (
          <button className="btn" disabled={busy} onClick={() => setConfirm("remove")}>
            Remove from my list
          </button>
        )}
        {confirm === "remove" && (
          <>
            <span>{m.status === "pending" ? "Remove this unpaid membership?" : "Remove this ended membership from your list?"}</span>
            <button className="btn danger" disabled={busy} onClick={() => void act("remove")}>
              Remove
            </button>
            <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
              Keep
            </button>
          </>
        )}
      </div>
    </li>
  );
}

export function MyMemberships({ checkout }: { checkout: string | null }) {
  const session = useSession();
  const [rows, setRows] = useState<MyMembership[] | null>(null);
  const [said, setSaid] = useState(checkout === "done" ? "Payment received. Your membership shows as active once Stripe confirms it." : "");
  const [failed, setFailed] = useState(checkout === "cancelled" ? "Payment was not finished, so nothing was charged." : "");
  const token = tokenOf(session);
  const client = token ? membershipClient(token) : null;

  const load = useCallback(async () => {
    if (!token) return;
    const r = await membershipClient(token).mine();
    if (r.ok) setRows(r.data.memberships);
    else setFailed(r.message);
  }, [token]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <Page eyebrow="Runout account" title="Your memberships">
      <Said text={failed} alert />
      <Said text={said} />
      {session.kind === "off" && <p className="muted">{OFF}</p>}
      {session.kind === "loading" && <p className="empty">Loading</p>}
      {session.kind === "signed-out" && <SignInFirst what="see your memberships" />}
      {client && rows === null && <p className="empty">Loading</p>}
      {client && rows !== null && rows.length === 0 && <p className="empty">{"You aren't a member anywhere yet."}</p>}
      {client && rows !== null && rows.length > 0 && (
        <ul className="memberships-list" aria-label="Your memberships">
          {rows.map((m) => (
            <MyRow
              key={m.id}
              m={m}
              client={client}
              onChange={() => void load()}
              onSay={(s, alert) => {
                if (alert) {
                  setFailed(s);
                  setSaid("");
                } else {
                  setSaid(s);
                  setFailed("");
                }
              }}
            />
          ))}
        </ul>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------------------
// The venue's staff: plans and members
// ---------------------------------------------------------------------------

type Draft = PlanDraft;
const EMPTY = EMPTY_PLAN;

// The plan form's conversions are shared with the phone (@runout/api/plan-form).
export { centsOf };

function PlanForm({ start, onSave, onCancel, fixedInterval }: { start: Draft; onSave: (d: Draft) => Promise<string | null>; onCancel?: () => void; fixedInterval: boolean }) {
  const [d, setD] = useState(start);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (centsOf(d.price) === null) return setError({ field: "priceCents", message: "Type the price in dollars, like 25 or 25.50." });
    setBusy(true);
    const failed = await onSave(d);
    setBusy(false);
    setError(failed ? { field: "", message: failed } : null);
    if (!failed && !onCancel) setD(EMPTY);
  };
  return (
    <form className="card stack" onSubmit={(e) => void save(e)}>
      <label className="field">
        <span>Plan name</span>
        <input value={d.name} maxLength={MAX_PLAN_NAME} required onChange={(e) => setD({ ...d, name: e.target.value })} />
      </label>
      <label className="field">
        <span>Price in dollars</span>
        <input
          value={d.price}
          inputMode="decimal"
          required
          aria-invalid={error?.field === "priceCents" || undefined}
          onChange={(e) => setD({ ...d, price: e.target.value })}
        />
      </label>
      <label className="field">
        <span>Renews every</span>
        <select value={d.interval} disabled={fixedInterval} onChange={(e) => setD({ ...d, interval: e.target.value as Draft["interval"] })}>
          {INTERVALS.map((i) => (
            <option key={i} value={i}>
              {i}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Percent off event entries for members</span>
        <input value={d.discount} inputMode="numeric" onChange={(e) => setD({ ...d, discount: e.target.value })} />
      </label>
      {error && (
        <p className="banner" role="alert">
          {error.message}
        </p>
      )}
      <div className="memberships-actions">
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Saving..." : onCancel ? "Save plan" : "Add plan"}
        </button>
        {onCancel && (
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

const bodyOf = planBodyOf;

export function ManageMemberships({ venueId }: { venueId: string }) {
  const session = useSession();
  const token = tokenOf(session);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [events, setEvents] = useState<VenueEvent[] | null>(null);
  const [link, setLink] = useState("");
  const [filter, setFilter] = useState<MembershipStatus | "">("");
  // The counter's name search: over the rows already loaded, so it shows staff nothing new.
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [failed, setFailed] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const now = useNow();

  const load = useCallback(async () => {
    if (!token) return;
    const c = membershipClient(token);
    const m = await c.members(venueId, filter || undefined);
    if (!m.ok) {
      if (m.status === 403) setForbidden(true);
      else setFailed(m.message);
      return;
    }
    setMembers(m.data.members);
    // Closed plans too, so an owner or manager can reopen one.
    const p = await c.allPlans(venueId);
    if (p.ok) setPlans(p.data.plans);
    const e = await c.venueEvents(venueId);
    if (e.ok) setEvents(e.data.events);
  }, [token, venueId, filter]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  if (session.kind === "off") return <Page eyebrow="Venue" title="Memberships"><p className="muted">{OFF}</p></Page>;
  if (session.kind === "loading") return <Page eyebrow="Venue" title="Memberships"><p className="empty">Loading</p></Page>;
  if (session.kind === "signed-out") return <Page eyebrow="Venue" title="Memberships"><SignInFirst what="manage this venue's memberships" /></Page>;
  if (forbidden) return <Page eyebrow="Venue" title="Memberships"><p className="banner" role="alert">{"Only this venue's staff can see its members."}</p></Page>;
  const c = membershipClient(token);
  const shownMembers = members === null ? [] : searchMembers(members, search);
  const say = (text: string) => {
    setSaid(text);
    setFailed("");
  };

  return (
    <Page eyebrow="Venue" title="Memberships">
      <Said text={failed} alert />
      <Said text={said} />
      <section className="stack" aria-labelledby="plans-h">
        <h2 id="plans-h" className="memberships-h2">Plans</h2>
        <p className="muted">Owners and managers can add, edit and close plans. A price change applies to new members only.</p>
        {plans?.map((p) =>
          editing === p.id ? (
            <PlanForm
              key={p.id}
              start={draftOf(p)}
              fixedInterval
              onCancel={() => setEditing(null)}
              onSave={async (d) => {
                const b = bodyOf(d);
                const r = await c.editPlan(venueId, p.id, { name: b.name, priceCents: b.priceCents, eventDiscountPct: b.eventDiscountPct });
                if (!r.ok) return r.message;
                setEditing(null);
                say(`Saved ${r.data.plan.name}.`);
                await load();
                return null;
              }}
            />
          ) : (
            <div key={p.id} className="card memberships-row">
              <span>
                <strong>{p.name}</strong> {money(p.priceCents, p.currency)} {every(p.interval)}
                {p.eventDiscountPct > 0 ? `, ${p.eventDiscountPct}% off events` : ""}
                {p.active ? "" : " (closed to new members)"}
              </span>
              <span className="memberships-actions">
                <button className="btn" onClick={() => setEditing(p.id)}>
                  Edit
                </button>
                {p.active ? (
                  <button
                    className="btn"
                    onClick={async () => {
                      const r = await c.closePlan(venueId, p.id);
                      if (!r.ok) return setFailed(r.message);
                      say(`${p.name} is closed to new members. Current members keep it to the end of their paid period.`);
                      await load();
                    }}
                  >
                    Close to new members
                  </button>
                ) : (
                  <button
                    className="btn"
                    onClick={async () => {
                      const r = await c.editPlan(venueId, p.id, { active: true });
                      if (!r.ok) return setFailed(r.message);
                      say(`${p.name} is open to new members again.`);
                      await load();
                    }}
                  >
                    Reopen
                  </button>
                )}
              </span>
            </div>
          ),
        )}
        <PlanForm
          start={EMPTY}
          fixedInterval={false}
          onSave={async (d) => {
            const r = await c.makePlan(venueId, bodyOf(d));
            if (!r.ok) return r.message;
            say(`Added ${r.data.plan.name}.`);
            await load();
            return null;
          }}
        />
      </section>

      <section className="stack" aria-labelledby="events-h">
        <h2 id="events-h" className="memberships-h2">Events at this venue</h2>
        <p className="muted">
          Members see their member price on these events&apos; sign-up pages. A director asks from their event (the Sign-ups tab), and the requests
          wait below for an owner or manager. Owners and managers who run an event can also add it here with its director link (Copy director
          link, on the event). The link is only checked, never kept.
        </p>
        {token && <HallRequests venueId={venueId} token={token} hallName="this venue" onChanged={() => void load()} />}
        {events === null && <p className="empty">Loading</p>}
        {events !== null && events.length === 0 && <p className="empty">No events here yet.</p>}
        {events !== null && events.length > 0 && (
          <ul className="memberships-list" aria-label="Events at this venue">
            {events.map((e) => (
              <li key={e.eventId} className="card memberships-row">
                <span>
                  <strong>{e.name || e.eventId}</strong>
                  {e.date ? <span className="muted"> {e.date}</span> : null}
                </span>
                <button
                  className="btn"
                  onClick={async () => {
                    const r = await c.setEventVenue(e.eventId, null);
                    if (!r.ok) return setFailed(r.message);
                    say(`${e.name || "The event"} is no longer at this venue. Its sign-up page shows the full entry.`);
                    await load();
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="card stack"
          onSubmit={async (ev) => {
            ev.preventDefault();
            const parsed = parseDirectorLink(link);
            if (!parsed) return setFailed("That isn't a director link. On the event, tap Copy director link, and paste it here.");
            const r = await c.setEventVenue(parsed.eventId, venueId, parsed.key);
            if (!r.ok) return setFailed(r.message);
            setLink("");
            say("Added. Members now see their member price on that event's sign-up page.");
            await load();
          }}
        >
          <label className="field">
            <span>Director link of an event you run here</span>
            <input className="input" value={link} onChange={(e) => setLink(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <button className="btn" type="submit" disabled={!link.trim()}>
            Add event
          </button>
        </form>
      </section>

      <section className="stack" aria-labelledby="members-h">
        <div className="memberships-row">
          <h2 id="members-h" className="memberships-h2">Members</h2>
          <label className="field memberships-filter">
            <span>Show</span>
            <select value={filter} onChange={(e) => setFilter(e.target.value as MembershipStatus | "")}>
              <option value="">Everyone</option>
              {MEMBERSHIP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_WORDS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Find a member</span>
          <input
            type="search"
            value={search}
            maxLength={MAX_SEARCH}
            autoComplete="off"
            spellCheck={false}
            placeholder="Type a name"
            onChange={(e) => setSearch(cleanSearch(e.target.value))}
          />
          <span className="muted">Check a member at the counter: their member pass shows the same plan and status as this list.</span>
        </label>
        <p className={members !== null && searchLine(shownMembers.length, members.length, search) ? "muted" : "visually-hidden"} role="status" aria-live="polite">
          {members !== null ? (searchLine(shownMembers.length, members.length, search) ?? "") : ""}
        </p>
        {members === null && <p className="empty">Loading</p>}
        {members !== null && members.length === 0 && <p className="empty">No members to show.</p>}
        {members !== null && shownMembers.length > 0 && (
          <ul className="memberships-list" aria-label="Members">
            {shownMembers.map((m) => (
              <li key={m.membershipId} className="card memberships-row">
                <span>
                  <strong>{m.name ?? "A player"}</strong> {m.planName}{" "}
                  {/* The same word the member's pass shows, by the same rule (member prices apply now). */}
                  <span className={`memberships-counter${counterWord(m, now).member ? " member" : ""}`}>{counterWord(m, now).word}</span>
                  <br />
                  <span className="muted">
                    {STATUS_WORDS[m.status]}
                    {m.periodEnd !== null ? `, paid through ${day(m.periodEnd)}` : ""}
                  </span>
                </span>
                {(m.status === "active" || m.status === "past_due") && (
                  <button
                    className="btn"
                    onClick={async () => {
                      const r = await c.cancelMember(venueId, m.membershipId);
                      if (!r.ok) return setFailed(r.message);
                      say(
                        r.data.membership.status === "cancelled"
                          ? `${m.name ?? "The member"}'s membership has ended. Stripe stops retrying the payment.`
                          : `${m.name ?? "The member"}'s membership ends on ${day(m.periodEnd)}.`,
                      );
                      await load();
                    }}
                  >
                    {m.status === "past_due" && (m.periodEnd ?? 0) <= now ? "End now" : "Cancel at period end"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
