import type { Metadata } from "next";
import { ResetForm } from "@/components/account";

export const metadata: Metadata = { title: "Choose a new password · Runout", robots: { index: false } };

export default function Page() {
  return <ResetForm />;
}
