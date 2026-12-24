import type { Metadata } from "next";
import { VenuePage } from "@/components/venues";

export const metadata: Metadata = { title: "Venue · Runout" };

export default function Page() {
  return <VenuePage />;
}
