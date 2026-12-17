import type { Metadata } from "next";
import { SignUpForm } from "@/components/account";

export const metadata: Metadata = { title: "Make an account · Runout", robots: { index: false } };

export default function Page() {
  return <SignUpForm />;
}
