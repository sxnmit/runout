import type { Metadata } from "next";
import Manage from "@/components/rankings/manage";

export const metadata: Metadata = { title: "Rankings desk · Runout", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  return <Manage venueId={venueId} />;
}
