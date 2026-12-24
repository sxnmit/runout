"use client";

// The web home page's landing blocks (app/page.tsx, v1 look "the hall at night"): a felt hero
// with the way in (start an event, or make an account), then what's on: a live event if there is
// one, tonight's events near you, halls near you and the top of the rankings. Each block reads
// the same public route the phone app uses and draws grey shapes while it loads. Every event time
// is on the hall's own clock (lib/landing.ts, @runout/domain/hall-time).

import Link from "next/link";
import { useEffect, useState } from "react";
import { leaderboardFromServer } from "@runout/api/rankings-client";
import { venueClient } from "@runout/api/venue-finder-client";
import type { LeaderboardRow } from "@runout/api/rankings";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import { formatDistance } from "@runout/domain/venue-finder";
import { Badge } from "@/components/shadcn/badge";
import { buttonVariants } from "@/components/shadcn/button";
import { TableOutline } from "@/components/table-outline";
import { HOME_CITY, entryText, eventDay, eventHref, eventTime, fetchUpcoming, hallInitials, hallsToShow, spotsText, splitEvents, type HomeEvents, type Loaded } from "@/lib/landing";
import { tablesText } from "@/lib/venue-form";

const listCard = "flex flex-col overflow-hidden rounded-box border border-solid border-border bg-card";
const rowLink = "landing-row flex min-h-14 items-center gap-3 px-4 py-3 text-foreground no-underline transition-colors duration-150 hover:bg-raised";

/** The felt band at the top: what Runout is and the two ways in. `onStart` moves to the new event form further down. */
export function LandingHero({ onStart }: { onStart: () => void }) {
  return (
    <section className="landing-hero relative overflow-hidden rounded-box bg-felt px-4 py-8 sm:px-8 sm:py-10" aria-labelledby="landing-title">
      <TableOutline className="pointer-events-none absolute -bottom-8 -right-16 h-40 w-auto text-foreground opacity-[0.12] sm:-right-4 sm:bottom-auto sm:top-1/2 sm:h-52 sm:-translate-y-1/2 lg:right-10" />
      <div className="relative flex max-w-xl flex-col gap-3">
        <span className="text-caption font-bold uppercase tracking-[0.08em] text-foreground opacity-80">Pool tournaments · {HOME_CITY}</span>
        <h1 id="landing-title" className="m-0 font-display text-title font-bold tracking-tight text-foreground sm:text-display">
          Run your next lives tournament from your phone
        </h1>
        <p className="m-0 text-body text-foreground opacity-80">The draw, tables, lives and payouts in one place. Players sign up and follow every rack live.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className={buttonVariants({ size: "lg" })} onClick={onStart}>
            New event
          </button>
          <Link className={buttonVariants({ variant: "outline", size: "lg", className: "border-foreground bg-transparent hover:bg-background" })} href="/account/sign-up">
            Sign up free
          </Link>
        </div>
        <p className="m-0 text-small text-foreground opacity-80">
          Have an account?{" "}
          <Link className="font-semibold text-foreground underline decoration-primary underline-offset-4" href="/account/sign-in">
            Sign in
          </Link>
        </p>
      </div>
    </section>
  );
}

/** Reads the three public lists once. A failure shows as an empty block, never an error on the home page. */
function useHomeData() {
  const [events, setEvents] = useState<Loaded<HomeEvents>>({ status: "loading" });
  const [halls, setHalls] = useState<Loaded<FinderResult[]>>({ status: "loading" });
  const [top, setTop] = useState<Loaded<LeaderboardRow[]>>({ status: "loading" });
  const [now] = useState(() => Date.now());
  useEffect(() => {
    const ask = new AbortController();
    void fetchUpcoming(HOME_CITY, now, { signal: ask.signal }).then((r) => {
      if (!ask.signal.aborted) setEvents(r.status === "ready" ? { status: "ready", data: splitEvents(r.data.events, now) } : { status: "failed" });
    });
    void venueClient(null)
      .find({ city: HOME_CITY })
      .then((r) => {
        if (!ask.signal.aborted) setHalls(r.ok ? { status: "ready", data: hallsToShow(r.data.results) } : { status: "failed" });
      });
    void leaderboardFromServer({ limit: 3 }, { signal: ask.signal }).then((r) => {
      if (!ask.signal.aborted) setTop(r.ok ? { status: "ready", data: r.data.rows.slice(0, 3) } : { status: "failed" });
    });
    return () => ask.abort();
  }, [now]);
  return { events, halls, top, now };
}

/** Everything that's on: live now, tonight near you, halls near you, the rankings. */
export function WhatsOn() {
  const { events, halls, top, now } = useHomeData();
  const live = events.status === "ready" ? events.data.live : [];
  return (
    <>
      {live.length > 0 && <LiveNow events={live} now={now} />}
      <div className="landing-grid">
        <Tonight events={events} now={now} />
        <HallsNear halls={halls} />
        <RankingsTeaser top={top} />
      </div>
    </>
  );
}

function SectionHead({ id, title, more }: { id: string; title: string; more?: { href: string; label: string } }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={id} className="m-0 text-subhead font-semibold">
        {title}
      </h2>
      {more && (
        <Link className="whitespace-nowrap text-small font-semibold text-muted-foreground no-underline hover:text-foreground" href={more.href}>
          {more.label} <span aria-hidden="true">›</span>
        </Link>
      )}
    </div>
  );
}

function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className={listCard} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="landing-row flex min-h-14 items-center gap-3 px-4 py-3">
          <span className="block h-8 w-14 shrink-0 rounded-control bg-raised" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="block h-4 w-3/5 rounded-control bg-raised" />
            <span className="block h-3 w-2/5 rounded-control bg-raised" />
          </span>
        </div>
      ))}
    </div>
  );
}

function Empty({ title, line, link }: { title: string; line: string; link?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-box border border-solid border-border bg-card px-4 py-6 text-center">
      <TableOutline className="h-12 w-auto text-border" />
      <p className="m-0 text-body font-semibold">{title}</p>
      <p className="m-0 text-small text-muted-foreground">
        {line}
        {link && (
          <>
            {" "}
            <Link className="font-semibold text-foreground no-underline hover:underline" href={link.href}>
              {link.label}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

/** The live event(s), each a felt-edged card: LIVE pill, name, hall, when it started and how many play. */
function LiveNow({ events, now }: { events: UpcomingEvent[]; now: number }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="live-now">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
        <h2 id="live-now" className="m-0 text-subhead font-semibold">
          Live now
        </h2>
      </div>
      <ul className="landing-live m-0 p-0">
        {events.slice(0, 4).map((e) => (
          <li key={e.id} className="flex">
            <Link className="flex min-w-0 flex-1 items-stretch overflow-hidden rounded-box border border-solid border-border bg-card text-foreground no-underline transition-colors duration-150 hover:bg-raised" href={eventHref(e, now)}>
              <span className="flex w-20 shrink-0 flex-col items-center justify-center gap-1 bg-felt px-2 py-4" aria-hidden="true">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ball-1">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ball-face text-caption font-bold leading-none text-ball-ink">9</span>
                </span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3">
                <Badge variant="live">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
                  Live
                </Badge>
                <strong className="truncate text-body font-semibold">{e.title}</strong>
                <span className="truncate text-small text-muted-foreground">
                  {e.hall.name} · started <time className="tabular-nums">{eventTime(e)}</time>
                </span>
              </span>
              {spotsText(e.runout) && (
                <span className="flex shrink-0 items-center pr-4 text-small font-semibold tabular-nums text-muted-foreground">{spotsText(e.runout)}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Tonight's events near you, time first on the hall's clock; the next ones when tonight is empty. */
function Tonight({ events, now }: { events: Loaded<HomeEvents>; now: number }) {
  const tonight = events.status === "ready" ? events.data.tonight : [];
  const later = events.status === "ready" ? events.data.later : [];
  const shown = tonight.length > 0 ? tonight.slice(0, 4) : later.slice(0, 4);
  const title = tonight.length > 0 || events.status !== "ready" ? "Tonight near you" : "Coming up near you";
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="tonight">
      <SectionHead id="tonight" title={title} more={{ href: "/venues", label: "Find a hall" }} />
      {events.status === "loading" ? (
        <LoadingRows />
      ) : shown.length === 0 ? (
        <Empty title={`No events posted near ${HOME_CITY} yet`} line="Halls post their tournament nights here." link={{ href: "/venues", label: "See the halls" }} />
      ) : (
        <ul className={`${listCard} m-0 p-0`}>
          {shown.map((e) => {
            const spots = spotsText(e.runout);
            const entry = entryText(e.runout);
            return (
              <li key={e.id} className="flex flex-col">
                <Link className={rowLink} href={eventHref(e, now)}>
                  <span className="flex w-24 min-w-24 shrink-0 flex-col">
                    {tonight.length === 0 && <span className="whitespace-nowrap text-caption font-semibold text-muted-foreground">{eventDay(e)}</span>}
                    <time className="whitespace-nowrap font-display text-body font-bold tabular-nums" dateTime={e.startsAt}>
                      {eventTime(e)}
                    </time>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong className="truncate text-body font-semibold">{e.title}</strong>
                    <span className="truncate text-small text-muted-foreground">
                      {e.hall.name}
                      {entry ? ` · ${entry}` : ""}
                    </span>
                  </span>
                  {spots && <span className={`shrink-0 whitespace-nowrap text-small font-semibold tabular-nums ${spots.startsWith("Full") ? "text-muted-foreground" : "text-status-ok"}`}>{spots}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** A few halls in the city, open ones first. */
function HallsNear({ halls }: { halls: Loaded<FinderResult[]> }) {
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="halls-near">
      <SectionHead id="halls-near" title="Halls near you" more={{ href: "/venues", label: "All halls" }} />
      {halls.status === "loading" ? (
        <LoadingRows />
      ) : halls.status === "failed" || halls.data.length === 0 ? (
        <Empty title={`No halls listed in ${HOME_CITY} yet`} line="Run a hall?" link={{ href: "/venues/manage", label: "List it on Runout" }} />
      ) : (
        <ul className={`${listCard} m-0 p-0`}>
          {halls.data.map((h) => (
            <li key={h.id} className="flex flex-col">
              <Link className={rowLink} href={`/venues/${encodeURIComponent(h.id)}`}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-felt font-display text-small font-bold text-foreground" aria-hidden="true">
                  {hallInitials(h.name)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="truncate text-body font-semibold">{h.name}</strong>
                  <span className="truncate text-small text-muted-foreground">
                    {[h.distanceKm !== null ? `${formatDistance(h.distanceKm)} away` : h.addressLine, tablesText(h.tables)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={`shrink-0 whitespace-nowrap text-small font-semibold ${h.openNow ? "text-status-ok" : "text-muted-foreground"}`}>{h.openNow ? "Open now" : "Closed"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The top three of the Runout leaderboard: 1 in yellow, 2 in ink, 3 muted. */
function RankingsTeaser({ top }: { top: Loaded<LeaderboardRow[]> }) {
  const tone = ["text-primary", "text-foreground", "text-muted-foreground"];
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="rankings-top">
      <SectionHead id="rankings-top" title="Rankings" more={{ href: "/rankings", label: "See all" }} />
      {top.status === "loading" ? (
        <LoadingRows />
      ) : top.status === "failed" || top.data.length === 0 ? (
        <Empty title="No rated games yet" line="Results from Runout events build the leaderboard." link={{ href: "/rankings", label: "How it works" }} />
      ) : (
        <ol className={`${listCard} m-0 p-0`}>
          {top.data.map((r, i) => (
            <li key={r.playerId} className="flex flex-col">
              <Link className={rowLink} href={`/rankings/players/${encodeURIComponent(r.playerId)}`}>
                {/* Ranks in the body face (Inter): Space Grotesk's 1 has a flag and a foot and its 3 a flat top, odd alone at this size (reviews 2 and 3). */}
                <span className={`w-8 shrink-0 text-subhead font-bold ${tone[i] ?? "text-muted-foreground"}`}>{r.rank}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="truncate text-body font-semibold">{r.name}</strong>
                  <span className="text-small tabular-nums text-muted-foreground">
                    {r.games === 1 ? "1 rated game" : `${r.games} rated games`}
                    {r.provisional ? " · provisional" : ""}
                  </span>
                </span>
                <span className="shrink-0 font-display text-subhead font-bold tabular-nums">{r.rating}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
