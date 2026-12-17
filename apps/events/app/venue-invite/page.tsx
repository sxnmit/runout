import type { Metadata } from "next";
import { InviteAccept } from "@/components/venue-staff";

// The invite token rides in the fragment (#...), which never reaches the server or a Referer header.
export const metadata: Metadata = { title: "Venue invite · Runout", robots: { index: false }, referrer: "no-referrer" };

export default function Page() {
  return <InviteAccept />;
}
