"use client";

// The venue finder pages:
//   /venues              find pool halls by city, or near you when you ask
//                        (the browser's location is only read after a tap)
//   /venues/[id]         a venue's public page: address, hours, open now,
//                        tables, photos, contact, upcoming events, and its
//                        membership plans when its staff linked the venue
//                        account that owns them (#344)
//   /venues/manage       venue staff: your venues, list a new one
//   /venues/manage/new   the form for a new venue
//   /venues/manage/[id]  edit it, post and remove events, link the venue
//                        account behind its membership plans, hide or show
//                        it, delete it (type its name)
// Rules are the server's (/api/v1/finder, /api/v1/venue-profiles) and the
// domain's (@runout/domain/venue-finder); this file only shows them.

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SiteHeader } from "@/components/site-nav";
import { DEFAULT_RADIUS_KM, TABLE_SIZES, TABLE_SIZE_LABELS, WEEKDAYS, formatDistance, type TableSize } from "@runout/domain/venue-finder";
import { venueClient, type VenueClient } from "@runout/api/venue-finder-client";
import { membershipClient } from "@runout/api/membership-client";
import { venueStaffClient } from "@runout/api/venue-staff-client";
import type { Plan } from "@runout/domain/membership";
import type { FinderReply, MyVenuesReply, VenueDetailReply, VenueProfile } from "@runout/api/venue-finder-contract";
import { accessToken, authClient, authEnabled } from "@/lib/auth";
import { blankForm, bodyOf, eventWhen, eventWhenParts, formOf, hallMainAction, hoursText, instantIn, tablesText, venueErrorView, weekdayIndexIn, type VenueForm } from "@/lib/venue-form";
import { Badge } from "@/components/shadcn/badge";
import { buttonVariants } from "@/components/shadcn/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/shadcn/card";
import { venueEventLink } from "@/lib/venue-event-link";
import { TableOutline } from "@/components/table-outline";
import { fetchEventStatus } from "@/lib/signup-api";
import type { PublicStatus } from "@runout/domain/my-signups";
import { linkChoices, linkedText, ownsLink, planLine, plansPath, priceText, shownPlans, type AccountChoice } from "@/lib/hall-plans";
import "@/app/venues.css";

function Page({ eyebrow, title, children, back }: { eyebrow: string; title: string; children: React.ReactNode; back?: { href: string; label: string } }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  return (
    <main className="app">
      <SiteHeader />
      <div className="content venues">
        {back && (
          <Link className="small" href={back.href}>
            {back.label}
          </Link>
        )}
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="title venues-heading" ref={heading} tabIndex={-1}>
            {title}
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}

/** A client with the signed-in person's token, or a public one. */
async function client(): Promise<VenueClient> {
  const auth = authClient();
  const token = auth ? await accessToken(auth.auth) : null;
  return venueClient(token);
}

// ---------------------------------------------------------------------------
// Finder
// ---------------------------------------------------------------------------

type Search = { city: string } | { latitude: number; longitude: number; radiusKm: number };

export function VenueFinder() {
  const [city, setCity] = useState("");
  const [radius, setRadius] = useState(DEFAULT_RADIUS_KM);
  const [found, setFound] = useState<FinderReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<"city" | "near" | null>(null);
  const [status, setStatus] = useState("");

  const run = useCallback(async (search: Search, kind: "city" | "near") => {
    setBusy(kind);
    setProblem(null);
    const r = await (await client()).find(search);
    setBusy(null);
    if (!r.ok) {
      setFound(null);
      setStatus("");
      return setProblem(r.code === "use-legacy" ? "The venue finder isn't switched on here yet." : r.message);
    }
    setFound(r.data);
    setStatus(r.data.results.length === 1 ? "1 venue found." : `${r.data.results.length} venues found.`);
  }, []);

  const nearMe = () => {
    if (!("geolocation" in navigator)) return setProblem("This browser can't share your location. Search by city instead.");
    setBusy("near");
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => void run({ latitude: Number(pos.coords.latitude.toFixed(4)), longitude: Number(pos.coords.longitude.toFixed(4)), radiusKm: radius }, "near"),
      () => {
        setBusy(null);
        // Old results would contradict "nothing was searched" (QA B3).
        setFound(null);
        setStatus("");
        setProblem("Your location wasn't shared, so nothing was searched. Type a city instead.");
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  };

  return (
    <Page eyebrow="Venues" title="Find a place to play">
      <form
        className="card stack"
        role="search"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run({ city }, "city");
        }}
      >
        <div className="venues-search">
          <label className="field">
            <span>City</span>
            <input className="input" name="city" autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} />
          </label>
          <button className="btn primary" type="submit" disabled={busy !== null}>
            {busy === "city" ? "Searching" : "Search"}
          </button>
        </div>
        <div className="venues-search">
          <label className="field">
            <span>Or near you, within</span>
            <select className="input" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
              {[5, 10, 25, 50, 100].map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </label>
          <button className="btn" type="button" onClick={nearMe} disabled={busy !== null}>
            {busy === "near" ? "Finding you" : "Use my location"}
          </button>
        </div>
        <p className="small muted">Your location is only read when you tap Use my location. It is used for this search and not saved.</p>
      </form>
      <p className="venues-sr" role="status" aria-live="polite">
        {status}
      </p>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {found && <Results found={found} />}
      <p className="small muted">
        Run a pool hall? <Link href="/venues/manage">List your venue</Link>.
      </p>
    </Page>
  );
}

function Results({ found }: { found: FinderReply }) {
  if (found.results.length === 0) {
    return (
      <p className="empty">
        {found.mode === "city" ? `No venues listed in ${found.city} yet.` : `No venues listed within ${found.radiusKm} km. Try a wider distance or search by city.`}
      </p>
    );
  }
  return (
    <ul className="venue-results" aria-label="Venues">
      {found.results.map((v) => (
        <li key={v.id}>
          {/* The spaces between the lines keep the link's spoken name apart: "Break Room 200 Sample Avenue", not "Room200". */}
          <Link className="card venue-card" href={`/venues/${v.id}`}>
            <span className="venues-h2">{v.name}</span>{" "}
            <span className="small muted">
              {v.addressLine}, {v.city}
            </span>{" "}
            <span className="venue-meta small">
              {v.distanceKm !== null && <span>{formatDistance(v.distanceKm)} away</span>}
              <span className={v.openNow ? "tag ok" : "tag"}>{v.openNow ? "Open now" : "Closed now"}</span>
              {tablesText(v.tables) && <span>{tablesText(v.tables)}</span>}
              {v.upcomingEvents > 0 && <span>{v.upcomingEvents === 1 ? "1 upcoming event" : `${v.upcomingEvents} upcoming events`}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Public venue page
// ---------------------------------------------------------------------------

export function VenuePage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? "");
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ready"; data: VenueDetailReply } | { kind: "error"; message: string; status: number }>({ kind: "loading" });
  // Bumped by "Try again" to read the venue once more.
  const [tries, setTries] = useState(0);
  const statuses = useEventStatuses(state.kind === "ready" ? state.data.events : []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await (await client()).get(id);
      if (!live) return;
      setState(r.ok ? { kind: "ready", data: r.data } : { kind: "error", message: r.message, status: r.status });
    })();
    return () => {
      live = false;
    };
  }, [id, tries]);

  if (state.kind === "loading") return <HallLoading />;
  if (state.kind === "error") {
    const view = venueErrorView(state.status);
    return (
      <Page eyebrow="Venue" title={view.title} back={{ href: "/venues", label: "Find a venue" }}>
        <p className={view.retry ? "banner" : "empty"} role={view.retry ? "alert" : undefined}>
          {state.message}
        </p>
        {view.retry && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setState({ kind: "loading" });
              setTries((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
      </Page>
    );
  }
  return <Hall data={state.data} statuses={statuses} onChanged={() => setTries((n) => n + 1)} />;
}

/**
 * The hall page's one yellow button under the hero (review 2, as the phone's hall page): tonight's
 * Runout event at this hall, or directions to it in a maps tab. A deleted event, or a hall with
 * no address, shows none.
 */
function HallMainButton({ action, statuses }: { action: ReturnType<typeof hallMainAction>; statuses: Record<string, PublicStatus> }) {
  const big = buttonVariants({ size: "lg", className: "w-full no-underline sm:w-auto sm:self-start" });
  if (action?.kind === "tonight") {
    const link = venueEventLink(action.eventId, statuses[action.eventId] ?? null);
    if (link) {
      return (
        <Link className={big} href={link.href} aria-label={`See tonight's event, ${action.title}`}>
          See tonight&apos;s event
        </Link>
      );
    }
    return null;
  }
  if (action?.kind === "directions") {
    return (
      <a className={big} href={action.href} target="_blank" rel="noopener noreferrer">
        Get directions
      </a>
    );
  }
  return null;
}

/**
 * A hall's page in the v1 look ("the hall at night"): a felt hero with the hall's name, where it
 * is, open now and its table count; then what a player came for (upcoming events, membership
 * plans) beside the facts (tables, hours, where). One column on a phone, two on a laptop.
 */
function Hall({ data, statuses, onChanged }: { data: VenueDetailReply; statuses: Record<string, PublicStatus>; onChanged: () => void }) {
  const { venue: v, events, openNow, canEdit } = data;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [v.name]);
  const sizes = TABLE_SIZES.filter((s) => v.tables[s] > 0);
  const tableCount = sizes.reduce((n, s) => n + v.tables[s], 0);
  const today = weekdayIndexIn(v.timezone);
  const area = [v.city, v.region].filter(Boolean).join(", ");
  // The page's one yellow button, as on the phone: tonight's event here, else directions.
  const [now] = useState(() => Date.now());
  const main = hallMainAction(v, events, now);
  return (
    <main className="app hall-app">
      <SiteHeader />
      <div className="content venues hall">
        <Link className="hall-back" href="/venues">
          <span aria-hidden="true">‹</span> Find a venue
        </Link>
        {v.hidden && (
          <p className="banner" role="status">
            This venue is hidden. Only you and Runout admins can see this page.
          </p>
        )}
        <header className="hall-hero relative overflow-hidden rounded-box bg-felt px-4 py-8 sm:px-6">
          <TableOutline className="pointer-events-none absolute -right-10 -top-6 h-44 w-auto text-foreground opacity-[0.12] sm:right-6 sm:top-1/2 sm:h-40 sm:-translate-y-1/2" />
          <div className="relative flex flex-col gap-2">
            <span className="text-caption font-bold uppercase tracking-[0.08em] text-foreground opacity-80">Pool hall · {v.city}</span>
            <h1 className="venues-heading m-0 font-display text-display font-bold tracking-tight text-foreground" ref={heading} tabIndex={-1}>
              {v.name}
            </h1>
            <p className="text-small text-foreground opacity-80">
              {v.addressLine}
              {area ? `, ${area}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {/* Open or closed is plain text (review 2: a bordered CLOSED NOW pill was the loudest thing on the felt). */}
              <span className={`text-small font-semibold ${openNow ? "text-status-ok" : "text-foreground opacity-80"}`}>{openNow ? "Open now" : "Closed now"}</span>
              {tableCount > 0 && (
                <span className="text-small font-semibold tabular-nums text-foreground">{tableCount === 1 ? "1 table" : `${tableCount} tables`}</span>
              )}
              {events.length > 0 && (
                <span className="text-small text-foreground opacity-80">
                  · {events.length === 1 ? "1 event coming up" : `${events.length} events coming up`}
                </span>
              )}
            </div>
          </div>
        </header>
        <HallMainButton action={main} statuses={statuses} />
        {canEdit && (
          <Link className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })} href={`/venues/manage/${v.id}`}>
            Edit this venue
          </Link>
        )}
        {v.photos.length > 0 && (
          <div className="venue-photos" role="group" aria-label="Photos">
            {v.photos.map((src, i) => (
              // Photos are hosted elsewhere; the venue's staff gave the addresses.
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src} src={src} alt={`${v.name}, photo ${i + 1}`} loading="lazy" referrerPolicy="no-referrer" />
            ))}
          </div>
        )}
        <div className="hall-grid">
          <div className="hall-col">
            <Card aria-labelledby="events">
              <CardHeader>
                <CardTitle id="events">Upcoming events</CardTitle>
              </CardHeader>
              <CardContent>
                {events.length === 0 ? (
                  <p className="text-small text-muted-foreground">Nothing posted yet. Check back soon.</p>
                ) : (
                  <ul className="venue-rows">
                    {events.map((e) => {
                      const link = e.eventId ? venueEventLink(e.eventId, statuses[e.eventId] ?? null) : null;
                      const when = eventWhenParts(e.startsAt, v.timezone);
                      return (
                        <li key={e.id} className="hall-event">
                          <span className="flex w-24 shrink-0 flex-col">
                            <span className="text-caption font-semibold text-muted-foreground">{when.day}</span>
                            <span className="text-body font-semibold tabular-nums text-foreground">{when.time}</span>
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-2">
                              <strong className="text-body font-semibold">
                                {link ? (
                                  <Link className="hall-link" href={link.href}>
                                    {e.title}
                                  </Link>
                                ) : (
                                  e.title
                                )}
                              </strong>
                              {link?.tag && (
                                <Badge variant={link.tag === "Live now" ? "live" : "outline"}>
                                  {link.tag === "Live now" && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />}
                                  {link.tag}
                                </Badge>
                              )}
                            </span>
                            {e.note && <span className="text-small text-muted-foreground">{e.note}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
            {v.venueAccountId && <HallPlans hallId={v.id} venueAccountId={v.venueAccountId} onUnlinked={onChanged} />}
            {v.about && (
              <Card aria-labelledby="about">
                <CardHeader>
                  <CardTitle id="about">About</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground" style={{ whiteSpace: "pre-line" }}>
                    {v.about}
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
          <div className="hall-col">
            {sizes.length > 0 && (
              <Card aria-labelledby="tables">
                <CardHeader>
                  <CardTitle id="tables">Tables</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="hall-tables">
                    {sizes.map((s) => (
                      <div key={s} className="flex flex-col gap-0.5 rounded-control bg-felt px-3 py-3">
                        <dt className="order-2 text-small text-foreground opacity-80">{TABLE_SIZE_LABELS[s]} {v.tables[s] === 1 ? "table" : "tables"}</dt>
                        <dd className="order-1 m-0 font-display text-title font-bold tabular-nums text-foreground">{v.tables[s]}</dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              </Card>
            )}
            <Card aria-labelledby="hours">
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle id="hours">Hours</CardTitle>
                <span className={`text-small font-semibold ${openNow ? "text-status-ok" : "text-muted-foreground"}`}>{openNow ? "Open now" : "Closed now"}</span>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <dl className="venue-hours">
                  {WEEKDAYS.map((day, i) => (
                    <div key={day} className={i === today ? "hall-today" : undefined} style={{ display: "contents" }}>
                      <dt>
                        {day}
                        {i === today && <span className="sr-only"> (today)</span>}
                      </dt>
                      <dd className="tabular-nums">{hoursText(v.hours[i] ?? null, v.timezone)}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-caption text-muted-foreground">Times are local to the venue ({v.timezone.replace(/_/g, " ")}).</p>
              </CardContent>
            </Card>
            <Card aria-labelledby="where">
              <CardHeader>
                <CardTitle id="where">Where</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-body">
                  {v.addressLine}
                  <br />
                  <span className="text-muted-foreground">{[v.city, v.region, v.postalCode].filter(Boolean).join(", ")}</span>
                </p>
                {(v.phone || v.email || v.website) && (
                  <p className="flex flex-wrap gap-2">
                    {v.phone && (
                      <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`tel:${v.phone.replace(/[^\d+]/g, "")}`}>
                        {v.phone}
                      </a>
                    )}
                    {v.email && (
                      <a className={buttonVariants({ variant: "outline", size: "sm", className: "max-w-full whitespace-normal break-all py-2" })} href={`mailto:${v.email}`}>
                        {v.email}
                      </a>
                    )}
                    {v.website && (
                      <a className={buttonVariants({ variant: "outline", size: "sm" })} href={v.website} rel="noopener noreferrer nofollow ugc" target="_blank">
                        Website
                      </a>
                    )}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </main>
  );
}

/**
 * The hall page while it loads: grey shapes of the real page (hero, then the two columns) in the
 * same 1040 px column, so nothing jumps when the hall arrives (design review 1). Said once to a
 * screen reader as "Loading the venue".
 */
function HallLoading() {
  const bar = "block rounded-control bg-raised";
  return (
    <main className="app hall-app">
      <SiteHeader />
      <div className="content venues hall" aria-busy="true">
        <p className="sr-only" role="status">
          Loading the venue
        </p>
        <span className={`${bar} h-5 w-28`} aria-hidden="true" />
        <div className="hall-hero flex flex-col gap-3 rounded-box bg-felt px-4 py-8 sm:px-6" aria-hidden="true">
          <span className="block h-3 w-32 rounded-control bg-foreground opacity-10" />
          <span className="block h-10 w-3/5 max-w-md rounded-control bg-foreground opacity-10" />
          <span className="block h-4 w-2/5 max-w-xs rounded-control bg-foreground opacity-10" />
          <span className="mt-2 block h-7 w-48 rounded-full bg-foreground opacity-10" />
        </div>
        <div className="hall-grid" aria-hidden="true">
          {[0, 1].map((col) => (
            <div key={col} className="hall-col">
              <div className="flex flex-col gap-4 rounded-box border border-solid border-border bg-card p-4">
                <span className={`${bar} h-5 w-40`} />
                <span className={`${bar} h-12 w-full`} />
                <span className={`${bar} h-12 w-full`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

/**
 * Each linked event's public state (setup, running, done, or missing when the
 * host deleted it), read once per page so its link opens the sign-up page or
 * the live view (#346). Unread or failed reads stay out of the map: the link
 * then opens the sign-up page, which handles every state itself.
 */
function useEventStatuses(events: readonly { eventId: string | null }[]): Record<string, PublicStatus> {
  const ids = [...new Set(events.map((e) => e.eventId).filter((id): id is string => Boolean(id)))].join("\n");
  const [statuses, setStatuses] = useState<Record<string, PublicStatus>>({});
  useEffect(() => {
    if (!ids) return;
    let live = true;
    void Promise.all(
      ids.split("\n").map(async (id) => {
        const r = await fetchEventStatus(id).catch(() => null);
        return [id, r?.ok ? r.value : null] as const;
      }),
    ).then((pairs) => {
      if (live) setStatuses(Object.fromEntries(pairs.filter(([, s]) => s !== null)));
    });
    return () => {
      live = false;
    };
  }, [ids]);
  return statuses;
}

/**
 * A linked hall's open membership plans (public, GET /api/v1/memberships/venues/:id/plans)
 * and the way to join one. An owner of the linked venue account also gets Unlink here,
 * since the link is theirs even on a hall page they don't own (decision 0036, D-L02).
 */
function HallPlans({ hallId, venueAccountId, onUnlinked }: { hallId: string; venueAccountId: string; onUnlinked: () => void }) {
  const [plans, setPlans] = useState<{ kind: "loading" } | { kind: "ready"; plans: Plan[] } | { kind: "failed" }>({ kind: "loading" });
  const signed = useSigned();
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void membershipClient(null)
      .plans(venueAccountId)
      .then((r) => {
        if (live) setPlans(r.ok ? { kind: "ready", plans: shownPlans(r.data.plans) } : { kind: "failed" });
      });
    return () => {
      live = false;
    };
  }, [venueAccountId]);
  const token = signed.kind === "ready" ? signed.token : null;
  useEffect(() => {
    if (!token) return;
    let live = true;
    void venueStaffClient(token)
      .myVenues()
      .then((r) => {
        if (live) setMine(r.ok && ownsLink(venueAccountId, linkChoices(r.data.venues)));
      });
    return () => {
      live = false;
    };
  }, [token, venueAccountId]);
  const unlink = async () => {
    if (signed.kind !== "ready") return;
    setBusy(true);
    setProblem(null);
    const r = await signed.api.linkAccount(hallId, null);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    onUnlinked();
  };
  return (
    <Card aria-labelledby="memberships" aria-busy={plans.kind === "loading"}>
      <CardHeader>
        <CardTitle id="memberships">Memberships</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {plans.kind === "loading" && <p className="text-small text-muted-foreground">Loading plans</p>}
        {plans.kind === "failed" && <p className="text-small text-muted-foreground">Couldn&apos;t load the plans just now.</p>}
        {plans.kind === "ready" && plans.plans.length === 0 && <p className="text-small text-muted-foreground">No membership plans yet.</p>}
        {plans.kind === "ready" && plans.plans.length > 0 && (
          <ul className="venue-rows" aria-label="Membership plans">
            {plans.plans.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-4">
                <span className="sr-only">{planLine(p)}</span>
                <span className="flex min-w-0 flex-col gap-0.5" aria-hidden="true">
                  <span className="text-body font-semibold">{p.name}</span>
                  {p.eventDiscountPct > 0 && <span className="text-small text-muted-foreground">{p.eventDiscountPct}% off event entries</span>}
                </span>
                <span className="flex shrink-0 items-baseline gap-1 whitespace-nowrap" aria-hidden="true">
                  <span className="font-display text-subhead font-bold tabular-nums">{priceText(p.priceCents, p.currency)}</span>
                  <span className="text-small text-muted-foreground">{p.interval === "year" ? "a year" : "a month"}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {!(plans.kind === "ready" && plans.plans.length === 0) && (
          <Link className={buttonVariants({ className: "self-start" })} href={plansPath(venueAccountId)}>
            See plans and join
          </Link>
        )}
        {mine && (
          <div className="flex flex-col gap-2 border-0 border-t border-solid border-border pt-4">
            <p className="text-small text-muted-foreground">You own this venue account. Unlinking takes its plans off this hall page.</p>
            <button className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })} type="button" disabled={busy} onClick={unlink}>
              Unlink my venue account
            </button>
          </div>
        )}
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Staff: my venues, new, edit
// ---------------------------------------------------------------------------

type Signed = { kind: "loading" } | { kind: "off" } | { kind: "signed-out" } | { kind: "ready"; api: VenueClient; token: string };

function useSigned(): Signed {
  const [state, setState] = useState<Signed>(authEnabled ? { kind: "loading" } : { kind: "off" });
  useEffect(() => {
    const auth = authClient();
    if (!auth) return;
    let live = true;
    void accessToken(auth.auth).then((token) => {
      if (live) setState(token ? { kind: "ready", api: venueClient(token), token } : { kind: "signed-out" });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}

function SignInFirst() {
  return (
    <p className="empty">
      <Link href="/account/sign-in">Sign in</Link> to list or change a venue.
    </p>
  );
}

export function MyVenues() {
  const signed = useSigned();
  const [data, setData] = useState<MyVenuesReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (signed.kind !== "ready") return;
    void signed.api.mine().then((r) => (r.ok ? setData(r.data) : setProblem(r.message)));
  }, [signed]);

  return (
    <Page eyebrow="Venue staff" title="Your venues" back={{ href: "/venues", label: "Find a venue" }}>
      {signed.kind === "off" && <p className="empty">Accounts aren&apos;t switched on here yet.</p>}
      {signed.kind === "signed-out" && <SignInFirst />}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {data && (
        <>
          {data.venues.length === 0 ? (
            <p className="empty">You haven&apos;t listed a venue yet.</p>
          ) : (
            <ul className="venue-results" aria-label="Your venues">
              {data.venues.map((v) => (
                <li key={v.id} className="card venue-row">
                  <span className="stack" style={{ gap: 2 }}>
                    <strong>{v.name}</strong>
                    <span className="small muted">
                      {v.city}
                      {v.hidden ? " · Hidden" : " · Listed"}
                    </span>
                  </span>
                  <Link className="btn small" href={`/venues/manage/${v.id}`}>
                    Edit
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data.canCreate ? (
            <Link className="btn primary" href="/venues/manage/new">
              List a venue
            </Link>
          ) : (
            data.createNote && <p className="small muted">{data.createNote}</p>
          )}
        </>
      )}
    </Page>
  );
}

const TEXT_FIELDS: { key: keyof VenueForm; label: string; auto?: string; hint?: string }[] = [
  { key: "name", label: "Venue name", auto: "organization" },
  { key: "addressLine", label: "Street address", auto: "street-address" },
  { key: "city", label: "City", auto: "address-level2" },
  { key: "region", label: "Province or state", auto: "address-level1" },
  { key: "postalCode", label: "Postal code", auto: "postal-code" },
];

function ProfileForm({ initial, submit, label }: { initial: VenueForm; submit: (f: VenueForm) => Promise<{ field: string | null; message: string } | null>; label: string }) {
  const [f, setF] = useState(initial);
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof VenueForm>(key: K, value: VenueForm[K]) => setF((now) => ({ ...now, [key]: value }));
  const errorFor = (field: string) =>
    problem && problem.field !== null && (problem.field === field || problem.field.startsWith(`${field}.`)) ? (
      <p className="field-error" role="alert" id={`${field}-error`}>
        {problem.message}
      </p>
    ) : null;
  const invalid = (field: string) => (problem?.field === field || problem?.field?.startsWith(`${field}.`) ? { "aria-invalid": true, "aria-describedby": `${field}-error` } : {});

  return (
    <form
      className="stack"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const p = await submit(f);
        setBusy(false);
        setProblem(p);
      }}
    >
      <section className="card stack" aria-labelledby="f-where">
        <h2 className="venues-h2" id="f-where">
          Where
        </h2>
        {TEXT_FIELDS.map(({ key, label: l, auto }) => (
          <div key={key} className="stack" style={{ gap: 4 }}>
            <label className="field">
              <span>{l}</span>
              <input className="input" autoComplete={auto} value={f[key] as string} onChange={(e) => set(key, e.target.value as never)} {...invalid(key)} />
            </label>
            {errorFor(key)}
          </div>
        ))}
        <div className="venue-two">
          <label className="field">
            <span>Latitude</span>
            <input className="input" inputMode="decimal" value={f.latitude} onChange={(e) => set("latitude", e.target.value)} {...invalid("latitude")} />
          </label>
          <label className="field">
            <span>Longitude</span>
            <input className="input" inputMode="decimal" value={f.longitude} onChange={(e) => set("longitude", e.target.value)} {...invalid("longitude")} />
          </label>
        </div>
        {errorFor("latitude")}
        {errorFor("longitude")}
        <p className="small muted">
          Needed to show up in &quot;near me&quot; searches. In most map apps, press and hold on your door and copy the two numbers (like 43.6487, -79.3774).
        </p>
      </section>

      <section className="card stack" aria-labelledby="f-hours">
        <h2 className="venues-h2" id="f-hours">
          Hours
        </h2>
        <div className="venue-hours-edit">
          {WEEKDAYS.map((day, i) => {
            const d = f.days[i];
            const setDay = (next: Partial<typeof d>) => set("days", f.days.map((x, j) => (j === i ? { ...x, ...next } : x)));
            return (
              <div key={day} style={{ display: "contents" }}>
                <label className="check">
                  <input type="checkbox" checked={d.open} onChange={(e) => setDay({ open: e.target.checked })} /> {day}
                </label>
                <input className="input" type="time" aria-label={`${day} opens`} value={d.from} disabled={!d.open} onChange={(e) => setDay({ from: e.target.value })} />
                <input className="input" type="time" aria-label={`${day} closes`} value={d.to} disabled={!d.open} onChange={(e) => setDay({ to: e.target.value })} />
                <span className="small muted">{d.open ? "" : "Closed"}</span>
              </div>
            );
          })}
        </div>
        {errorFor("hours")}
        <p className="small muted">A closing time earlier than the opening time runs past midnight (6 PM to 2 AM).</p>
        <label className="field">
          <span>Time zone</span>
          <input className="input" value={f.timezone} onChange={(e) => set("timezone", e.target.value)} {...invalid("timezone")} />
        </label>
        {errorFor("timezone")}
      </section>

      <section className="card stack" aria-labelledby="f-tables">
        <h2 className="venues-h2" id="f-tables">
          Tables
        </h2>
        <div className="venue-two">
          {TABLE_SIZES.map((s: TableSize) => (
            <label key={s} className="field">
              <span>{TABLE_SIZE_LABELS[s]}</span>
              <input
                className="input"
                inputMode="numeric"
                value={f.tables[s]}
                onChange={(e) => set("tables", { ...f.tables, [s]: e.target.value })}
                {...invalid(`tables.${s}`)}
              />
            </label>
          ))}
        </div>
        {errorFor("tables")}
      </section>

      <section className="card stack" aria-labelledby="f-contact">
        <h2 className="venues-h2" id="f-contact">
          Contact and photos
        </h2>
        <p className="small muted">Everything here is shown to the public. Use the venue&apos;s phone and email, not a personal one.</p>
        {(["phone", "email", "website"] as const).map((key) => (
          <div key={key} className="stack" style={{ gap: 4 }}>
            <label className="field">
              <span>{key === "phone" ? "Phone" : key === "email" ? "Email" : "Website (https://...)"}</span>
              <input
                className="input"
                type={key === "email" ? "email" : key === "phone" ? "tel" : "url"}
                value={f[key]}
                onChange={(e) => set(key, e.target.value)}
                {...invalid(key)}
              />
            </label>
            {errorFor(key)}
          </div>
        ))}
        <label className="field">
          <span>Photo addresses, one per line (https://..., up to 8)</span>
          <textarea className="input" rows={3} value={f.photos} onChange={(e) => set("photos", e.target.value)} {...invalid("photos")} />
        </label>
        {errorFor("photos")}
        <p className="small muted">Runout saves only the addresses. Use pictures you have the right to share.</p>
        <label className="field">
          <span>About</span>
          <textarea className="input" rows={4} value={f.about} onChange={(e) => set("about", e.target.value)} {...invalid("about")} />
        </label>
        {errorFor("about")}
      </section>

      {problem && (problem.field === null || problem.field === "" || problem.field === "country") && (
        <p className="field-error" role="alert">
          {problem.message}
        </p>
      )}
      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? "Saving" : label}
      </button>
    </form>
  );
}

export function NewVenue() {
  const signed = useSigned();
  const router = useRouter();
  return (
    <Page eyebrow="Venue staff" title="List a venue" back={{ href: "/venues/manage", label: "Your venues" }}>
      {signed.kind === "off" && <p className="empty">Accounts aren&apos;t switched on here yet.</p>}
      {signed.kind === "signed-out" && <SignInFirst />}
      {signed.kind === "ready" && (
        <ProfileForm
          initial={blankForm()}
          label="List this venue"
          submit={async (f) => {
            const r = await signed.api.create(bodyOf(f));
            if (!r.ok) return { field: r.field, message: r.message };
            router.push(`/venues/manage/${r.data.id}?listed=1`);
            return null;
          }}
        />
      )}
    </Page>
  );
}

export function EditVenue() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? "");
  const signed = useSigned();
  const router = useRouter();
  const [data, setData] = useState<VenueDetailReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (signed.kind !== "ready") return;
    const r = await signed.api.get(id);
    if (!r.ok) return setProblem(r.message);
    if (!r.data.canEdit) return setProblem("Only this venue's owner or a Runout admin can change it.");
    setData(r.data);
  }, [signed, id]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (new URLSearchParams(window.location.search).has("listed")) setSaved("Your venue is listed. Anyone can find it now.");
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  if (signed.kind === "off") return <Page eyebrow="Venue staff" title="Edit venue"><p className="empty">Accounts aren&apos;t switched on here yet.</p></Page>;
  if (signed.kind === "signed-out") return <Page eyebrow="Venue staff" title="Edit venue"><SignInFirst /></Page>;
  if (!data) {
    return (
      <Page eyebrow="Venue staff" title={problem ? "Can't edit this venue" : "Loading"} back={{ href: "/venues/manage", label: "Your venues" }}>
        {problem && <p className="empty">{problem}</p>}
      </Page>
    );
  }
  const { api, token } = signed as { kind: "ready"; api: VenueClient; token: string };
  const v: VenueProfile = data.venue;

  const act = async (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string) => {
    setBusy(true);
    setSaved(null);
    setProblem(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setSaved(done);
    await load();
  };

  return (
    <Page eyebrow="Venue staff" title={v.name} back={{ href: "/venues/manage", label: "Your venues" }}>
      <p className="venues-sr" role="status" aria-live="polite">
        {saved ?? ""}
      </p>
      {saved && <p className="banner">{saved}</p>}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <div className="btn-row">
        <Link className="btn" href={`/venues/${v.id}`}>
          See the public page
        </Link>
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => act(() => api.setHidden(v.id, !v.hidden), v.hidden ? "Listed again. It shows in the finder." : "Hidden. It no longer shows in the finder.")}
        >
          {v.hidden ? "List it again" : "Hide from the finder"}
        </button>
      </div>
      <p className="small muted">{v.hidden ? "Hidden: only you and Runout admins can see it." : "Listed: anyone can find it."}</p>

      <ProfileForm
        key={v.updatedAt}
        initial={formOf(v)}
        label="Save changes"
        submit={async (f) => {
          const r = await api.update(v.id, bodyOf(f));
          if (!r.ok) return { field: r.field, message: r.message };
          setSaved("Saved.");
          await load();
          return null;
        }}
      />

      <AccountLink venue={v} api={api} token={token} onChange={load} />

      <EventsEditor venue={v} events={data.events} api={api} onChange={load} />

      <section className="card stack" aria-labelledby="f-delete">
        <h2 className="venues-h2" id="f-delete">
          Delete this venue
        </h2>
        <p className="small">This removes the venue and its events for good. To stop showing it for a while, hide it instead.</p>
        <label className="field">
          <span>Type the venue&apos;s name to confirm: {v.name}</span>
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <button
          className="btn danger"
          type="button"
          disabled={busy || confirm.trim() === ""}
          onClick={async () => {
            setBusy(true);
            const r = await api.remove(v.id, confirm);
            setBusy(false);
            if (!r.ok) return setProblem(r.message);
            router.push("/venues/manage");
          }}
        >
          Delete venue
        </button>
      </section>
    </Page>
  );
}

/**
 * Links this hall page to the venue account that runs the room and owns its
 * membership plans, or unlinks it. Only venue accounts the user owns are
 * offered, a link to an account they don't own stays as it is (its owners
 * control it), and linking an account that backs another hall page moves it
 * here; the server checks again.
 */
function AccountLink({ venue, api, token, onChange }: { venue: VenueProfile; api: VenueClient; token: string; onChange: () => Promise<void> }) {
  const [choices, setChoices] = useState<AccountChoice[] | null>(null);
  const [picked, setPicked] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void venueStaffClient(token)
      .myVenues()
      .then((r) => {
        if (!live) return;
        const list = r.ok ? linkChoices(r.data.venues) : [];
        setChoices(list);
        if (!r.ok) setProblem(r.message);
      });
    return () => {
      live = false;
    };
  }, [token]);
  const linked = venue.venueAccountId;
  const mayChange = !linked || ownsLink(linked, choices ?? []);
  const others = mayChange ? (choices ?? []).filter((c) => c.venueId !== linked) : [];
  const choice = picked || others[0]?.venueId || "";

  const change = async (to: string | null, done: string) => {
    setBusy(true);
    setProblem(null);
    setSaid("");
    const r = await api.linkAccount(venue.id, to);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setPicked("");
    setSaid(done);
    await onChange();
  };

  return (
    <section className="card stack" aria-labelledby="f-account">
      <h2 className="venues-h2" id="f-account">
        Memberships
      </h2>
      <p className="small">{linkedText(linked, choices ?? [])}</p>
      {choices !== null && others.length > 0 && (
        <div className="venues-search">
          <label className="field">
            <span>{linked ? "Link a different venue account" : "Venue account with the plans"}</span>
            <select className="input" value={choice} onChange={(e) => setPicked(e.target.value)}>
              {others.map((c) => (
                <option key={c.venueId} value={c.venueId}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" type="button" disabled={busy || !choice} onClick={() => change(choice, "Linked. The plans show on the public page.")}>
            Link
          </button>
        </div>
      )}
      {others.length > 0 && <p className="small muted">If that venue account is linked to another hall page, linking moves it here.</p>}
      {choices !== null && others.length === 0 && !linked && (
        <p className="small muted">
          You don&apos;t own a venue account yet. Venue accounts are where membership plans are made, and their owners link them to a hall page.
        </p>
      )}
      {/* The hall page's owner may always clear it (0193); changing it needs owner on the linked account. */}
      {linked && choices !== null && (
        <button className="btn" type="button" disabled={busy} onClick={() => change(null, "Unlinked. The plans no longer show on the public page.")}>
          Unlink
        </button>
      )}
      <p className="venues-sr" role="status" aria-live="polite">
        {said}
      </p>
      {said && <p className="small muted">{said}</p>}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function EventsEditor({ venue, events, api, onChange }: { venue: VenueProfile; events: VenueDetailReply["events"]; api: VenueClient; onChange: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <section className="card stack" aria-labelledby="f-events">
      <h2 className="venues-h2" id="f-events">
        Upcoming events
      </h2>
      {events.length === 0 ? (
        <p className="small muted">No upcoming events posted.</p>
      ) : (
        <ul className="venue-rows">
          {events.map((e) => (
            <li key={e.id} className="venue-row">
              <span className="stack" style={{ gap: 2 }}>
                <strong>{e.title}</strong>
                <span className="small muted">{eventWhen(e.startsAt, venue.timezone)}</span>
              </span>
              <button
                className="btn small"
                type="button"
                disabled={busy}
                aria-label={`Remove ${e.title}`}
                onClick={async () => {
                  setBusy(true);
                  const r = await api.removeEvent(venue.id, e.id);
                  setBusy(false);
                  if (!r.ok) return setProblem({ field: null, message: r.message });
                  await onChange();
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await api.addEvent(venue.id, {
            title,
            startsAt: instantIn(starts, venue.timezone) ?? starts,
            endsAt: ends ? (instantIn(ends, venue.timezone) ?? ends) : null,
            eventId: code || null,
            note,
          });
          setBusy(false);
          if (!r.ok) return setProblem({ field: r.field, message: r.message });
          setProblem(null);
          setTitle("");
          setStarts("");
          setEnds("");
          setCode("");
          setNote("");
          await onChange();
        }}
      >
        <h3 className="small">Post an event</h3>
        <label className="field">
          <span>Event name</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="venue-two">
          <label className="field">
            <span>Starts (venue time)</span>
            <input className="input" type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
          </label>
          <label className="field">
            <span>Ends (optional)</span>
            <input className="input" type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Runout event code (optional, the part after /t/ in its link)</span>
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="field">
          <span>Note (optional)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {problem && (
          <p className="field-error" role="alert">
            {problem.message}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Posting" : "Post event"}
        </button>
      </form>
    </section>
  );
}
