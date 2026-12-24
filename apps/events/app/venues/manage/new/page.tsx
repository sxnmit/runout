import type { Metadata } from "next";
import { NewVenue } from "@/components/venues";

export const metadata: Metadata = { title: "List a venue · Runout", robots: { index: false } };

export default function Page() {
  return <NewVenue />;
}
