import type { Metadata } from "next";
import { EditVenue } from "@/components/venues";

export const metadata: Metadata = { title: "Edit venue · Runout", robots: { index: false } };

export default function Page() {
  return <EditVenue />;
}
