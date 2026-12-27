import type { Metadata } from "next";
import { AdminPlayers } from "@/components/admin";

// A plain title, so a tab or history entry doesn't say the page exists to someone who isn't an admin.
export const metadata: Metadata = { title: "Runout", robots: { index: false, follow: false } };

export default function Page() {
  return <AdminPlayers />;
}
