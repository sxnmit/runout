import type { Metadata } from "next";
import JoinTeam from "../join-team";

export const metadata: Metadata = { title: "Join a team · Runout", robots: { index: false } };

export default function Page() {
  return <JoinTeam />;
}
