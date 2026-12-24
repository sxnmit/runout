import type { Metadata } from "next";
import LeaguesHome from "../leagues-home";

export const metadata: Metadata = {
  title: "Leagues · Runout",
  description: "Find pool leagues near you taking teams, start a league, or open your team's page.",
};

export default function Page() {
  return <LeaguesHome />;
}
