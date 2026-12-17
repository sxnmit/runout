import type { Metadata } from "next";
import Profile from "@/components/rankings/profile";

export const metadata: Metadata = { title: "Player rankings · Runout" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Profile playerId={id} />;
}
