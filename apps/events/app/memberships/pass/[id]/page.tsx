import type { Metadata } from "next";
import { MemberPass } from "@/components/member-pass";

export const metadata: Metadata = { title: "Member pass · Runout", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MemberPass id={id} />;
}
