import type { Metadata } from "next";
import { ResendForm } from "@/components/account";

export const metadata: Metadata = { title: "Confirm your email · Runout", robots: { index: false } };

export default function Page() {
  return <ResendForm />;
}
