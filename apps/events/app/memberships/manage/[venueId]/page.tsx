import type { Metadata } from "next";
import { ManageMemberships } from "@/components/memberships";

export const metadata: Metadata = { title: "Venue memberships · Runout", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  return <ManageMemberships venueId={venueId} />;
}
