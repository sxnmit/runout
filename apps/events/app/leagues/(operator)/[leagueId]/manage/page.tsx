import type { Metadata } from "next";
import ManageLeague from "../../manage";

export const metadata: Metadata = { title: "Run your league · Runout", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params;
  return <ManageLeague leagueId={leagueId.toLowerCase()} />;
}
