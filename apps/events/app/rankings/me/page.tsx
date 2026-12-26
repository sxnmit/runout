import type { Metadata } from "next";
import MyRankings from "@/components/rankings/mine";

export const metadata: Metadata = { title: "My rankings · Runout" };

export default function Page() {
  return <MyRankings />;
}
