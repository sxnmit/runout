import type { Metadata } from "next";
import { MyMemberships } from "@/components/memberships";

export const metadata: Metadata = { title: "Your memberships · Runout", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const { checkout } = await searchParams;
  return <MyMemberships checkout={checkout === "done" || checkout === "cancelled" ? checkout : null} />;
}
