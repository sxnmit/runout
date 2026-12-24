import type { Metadata } from "next";
import SharedDrill from "@/components/practice-shared";

// A share link is a capability: keep it out of search engines and referrers.
export const metadata: Metadata = { title: "Shared drill · Runout", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedDrill token={token} />;
}
