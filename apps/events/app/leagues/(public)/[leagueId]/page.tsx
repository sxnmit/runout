import type { Metadata } from "next";
import LeaguePage from "../../league-page";

export const metadata: Metadata = { title: "League · Runout" };

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

// ?season=<id> opens that season; ?team=new also opens the captain's team form
// when the season takes teams (the "Register a team" step on Leagues near you).
export default async function Page({ params, searchParams }: { params: Promise<{ leagueId: string }>; searchParams: Promise<Query> }) {
  const { leagueId } = await params;
  const q = await searchParams;
  return <LeaguePage leagueId={leagueId.toLowerCase()} seasonId={one(q.season)?.toLowerCase()} startTeam={one(q.team) === "new"} />;
}
