import type { Metadata } from "next";
import { VenueFinder } from "@/components/venues";

export const metadata: Metadata = { title: "Find a place to play · Runout" };

export default function Page() {
  return <VenueFinder />;
}
