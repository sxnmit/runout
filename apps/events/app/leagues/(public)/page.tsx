import type { Metadata } from "next";
import LeaguesHome from "../leagues-home";

export const metadata: Metadata = { title: "Leagues · Runout" };

export default function Page() {
  return <LeaguesHome />;
}
