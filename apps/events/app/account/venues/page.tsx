import type { Metadata } from "next";
import { VenuesHome } from "@/components/venue-staff";

export const metadata: Metadata = { title: "Your venues · Runout", robots: { index: false } };

export default function Page() {
  return <VenuesHome />;
}
