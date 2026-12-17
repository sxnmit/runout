import type { Metadata } from "next";
import { ForgotForm } from "@/components/account";

export const metadata: Metadata = { title: "Reset your password · Runout", robots: { index: false } };

export default function Page() {
  return <ForgotForm />;
}
