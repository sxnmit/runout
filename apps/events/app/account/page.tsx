import type { Metadata } from "next";
import { AccountHome } from "@/components/account";

export const metadata: Metadata = { title: "Your account · Runout", robots: { index: false } };

export default function Page() {
  return <AccountHome />;
}
