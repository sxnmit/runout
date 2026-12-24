import type { Metadata } from "next";
import TeamPage from "../../../team-page";

export const metadata: Metadata = { title: "Your team · Runout", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ leagueId: string; seasonId: string; teamId: string }> }) {
  const { leagueId, seasonId, teamId } = await params;
  return <TeamPage leagueId={leagueId.toLowerCase()} seasonId={seasonId.toLowerCase()} teamId={teamId.toLowerCase()} />;
}
