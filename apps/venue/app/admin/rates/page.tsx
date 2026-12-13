import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Rates" };

export default function RatesPage() {
  return (
    <>
      <PageHead title="Rates" parent={{ href: "/admin", label: "Admin" }} />
      <Placeholder>What table time costs, by hour, time of day and day of the week.</Placeholder>
    </>
  );
}
