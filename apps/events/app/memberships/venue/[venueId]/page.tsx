import type { Metadata } from "next";
import { VenuePlans } from "@/components/memberships";

export const metadata: Metadata = { title: "Memberships · Runout" };

export default async function Page({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  return <VenuePlans venueId={venueId} />;
}
