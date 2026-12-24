import type { Metadata } from "next";
import NewLeague from "../new-league";

export const metadata: Metadata = { title: "Start a league · Runout", robots: { index: false } };

export default function Page() {
  return <NewLeague />;
}
