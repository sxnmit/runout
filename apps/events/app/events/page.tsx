// /events: upcoming events at pool halls, in a city or near you (the phone's Events tab).
// A city search (/events?city=Toronto&days=30) is read on the server, so the page loads with
// its list and can be shared; Near me is read in the browser only, after a tap, and its
// location never goes into the address.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { UpcomingEvents } from "@/components/upcoming";
import { pageQuery, pageTitle } from "@/lib/upcoming-view";
import { upcomingForPage } from "@/app/api/v1/server-deps";

type Query = Record<string, string | string[] | undefined>;

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }): Promise<Metadata> {
  const { city } = pageQuery(await searchParams);
  const description = city
    ? `Pool tournaments and events coming up at halls in ${city}, with entry fees and spots left.`
    : "Pool tournaments and events coming up at halls near you, with entry fees and spots left.";
  return { title: pageTitle(city), description, openGraph: { title: pageTitle(city), description } };
}

/** The server's read for a city search, at the time the page is drawn. */
async function load(city: string | null, days: number) {
  const now = Date.now();
  return { now, initial: city ? await upcomingForPage(city, days, now, await headers()) : null };
}

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const q = pageQuery(await searchParams);
  const { now, initial } = await load(q.city, q.days);
  // A new search is a new page: the key starts the screen afresh, dropping any Near me list.
  return <UpcomingEvents key={`${q.city ?? ""}|${q.days}`} city={q.city} days={q.days} initial={initial} now={now} />;
}
