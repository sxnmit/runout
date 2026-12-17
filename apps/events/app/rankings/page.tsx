import type { Metadata } from "next";
import { Suspense } from "react";
import Leaderboard from "@/components/rankings/leaderboard";

export const metadata: Metadata = { title: "Rankings · Runout" };

export default function Page() {
  return (
    <Suspense fallback={<p className="empty">Loading</p>}>
      <Leaderboard />
    </Suspense>
  );
}
