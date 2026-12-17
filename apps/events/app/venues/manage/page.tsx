import type { Metadata } from "next";
import { MyVenues } from "@/components/venues";

export const metadata: Metadata = { title: "Your venues · Runout", robots: { index: false } };

export default function Page() {
  return <MyVenues />;
}
