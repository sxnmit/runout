import type { Metadata } from "next";
import LeaguePage from "../../league-page";

export const metadata: Metadata = { title: "League · Runout" };

export default async function Page({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params;
  return <LeaguePage leagueId={leagueId.toLowerCase()} />;
}
