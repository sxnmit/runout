import type { Metadata } from "next";
import { Suspense } from "react";
import { VenueStaffPage } from "@/components/venue-staff";

export const metadata: Metadata = { title: "Venue staff · Runout", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={<main className="app" />}>
      <VenueStaffPage />
    </Suspense>
  );
}
